import type { Event } from "../types.ts";

// Markers compared against message text. The text itself is never kept.
const INTERRUPT_PREFIX = "[Request interrupted by user";
const REJECT_PREFIX = "The user doesn't want to proceed with this tool use";
const QUESTION_TOOL = "AskUserQuestion";
const PLAN_TOOL = "ExitPlanMode";
// Inbound agent messages: read and reacted to, but not typed, so `report`, never
// `prompt`. An interrupt marker is checked first and wins.
const AGENT_MARKERS = [
  "Another Claude session sent a message:",
  "<teammate-message",
  "<cross-session-message",
  "<task-notification>",
  "[Cross-session",
  "<ci-monitor-event>",
];
// Echoes of a command the human typed: the command itself is the prompt.
const OUTPUT_MARKERS = ["<bash-stdout>", "<local-command-stdout>"];

// The record types that are read; every other one is ignored.
const TYPES = ["user", "assistant", "permission-mode"] as const;
const isRead = (type: string | null): type is (typeof TYPES)[number] => (TYPES as readonly (string | null)[]).includes(type);

const NEWLINE = 10;
const COLON = 58;
const SPACE = 32;
// Whether the value at this offset is a "type", spaces around the colon or not.
function isType(bytes: Buffer, at: number): boolean {
  const skipBlanks = (i: number): number => {
    while (bytes[i - 1]! <= SPACE) i--;
    return i;
  };
  const colon = skipBlanks(at) - 1;
  const key = skipBlanks(colon);
  return bytes[colon] === COLON && bytes.toString("latin1", key - 6, key) === '"type"';
}

// Each line with a "type" of TYPES in it, decoded, with its offset. No other line
// can be a record of these types, so its bytes are never decoded. Text that quotes
// such a record does not match: JSON escapes the quotes inside a string.
function* linesToRead(bytes: Buffer): Generator<[offset: number, line: string]> {
  const names = TYPES.map((type) => ({ quoted: `"${type}"`, at: -1 }));
  for (let from = 0; ;) {
    for (const n of names) {
      if (n.at >= from) continue;
      let at = bytes.indexOf(n.quoted, from);
      while (at !== -1 && !isType(bytes, at)) at = bytes.indexOf(n.quoted, at + 1);
      n.at = at === -1 ? Infinity : at;
    }
    const at = Math.min(...names.map((n) => n.at));
    if (at === Infinity) return;
    const start = bytes.lastIndexOf(NEWLINE, at) + 1;
    const newline = bytes.indexOf(NEWLINE, at);
    const end = newline === -1 ? bytes.length : newline;
    yield [start, bytes.toString("utf8", start, end)];
    from = end;
  }
}

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

// A pasted screenshot puts an `image` block before the typed text, so the text
// block is searched for, not taken from content[0].
const firstText = (content: unknown): string | null => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  for (const b of content) if (isObj(b) && b.type === "text") return str(b.text);
  return null;
};

// A record older than the look-back yields only events derive() drops, so it is
// not parsed at all. Every "timestamp" in the line must be old, since a nested
// one can differ from the record's own. The skip waits for a first timestamped
// record, which the mode switches before it attach to; lines naming the two
// tools whose result the human writes are always parsed, for their ids.
// One pass over the line: it costs a fifth of JSON.parse.
const SKIP_SCAN = new RegExp(`"timestamp":"([^"]{20,40})"|${QUESTION_TOOL}|${PLAN_TOOL}`, "g");
function olderThan(line: string, cutoffMs: number): boolean {
  // Parsing an assistant record can update seenRequestIds even when its events
  // are outside the window. Preserve that deduplication state across the skip.
  if (line.includes('"requestId"')) return false;
  let any = false;
  for (const m of line.matchAll(SKIP_SCAN)) {
    if (m[1] === undefined || !(Date.parse(m[1]) < cutoffMs)) return false;
    any = true;
  }
  return any;
}

// What the lines before an offset leave for the lines after it. Stored in the cache.
export type ParserState = {
  lastTs: number | null;
  lastMode: string | null;
  pendingModeChanges: number;
  seenRequestIds: string[];
  askedIds: string[];
};
// `state` and `ended`, a count of events, stand before the last line, which has no newline yet and may change.
export type Parsed = { events: Event[]; ended: number; state: ParserState };

export const parseTranscript = (bytes: Buffer, cutoffMs = -Infinity): Event[] => parseFrom(null, bytes, cutoffMs).events;

export function parseFrom(from: ParserState | null, bytes: Buffer, cutoffMs: number): Parsed {
  const events: Event[] = [];
  let lastTs = from?.lastTs ?? null;
  let lastMode = from?.lastMode ?? null;
  let pendingModeChanges = from?.pendingModeChanges ?? 0;
  // Claude Code writes one record per content block of a response, repeating
  // the requestId and usage; only the first qualifying record counts.
  const seenRequestIds = new Set(from?.seenRequestIds);
  // Ids of the two tools whose result the human writes; every other
  // `tool_result` is the machine reporting back.
  const askedIds = new Set(from?.askedIds);
  const soFar = (): Omit<Parsed, "events"> => ({
    ended: events.length,
    state: { lastTs, lastMode, pendingModeChanges, seenRequestIds: [...seenRequestIds], askedIds: [...askedIds] },
  });
  const lastLine = bytes.lastIndexOf(NEWLINE) + 1;
  let atLastLine: Omit<Parsed, "events"> | undefined;

  // Claude Code writes no byte order mark, but an editor can; left in, it would
  // make the first record invalid JSON.
  for (const [offset, text] of linesToRead(bytes)) {
    const line = from === null && offset === 0 && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    if (offset === lastLine) atLastLine = soFar();
    if (lastTs !== null && lastTs < cutoffMs && olderThan(line, cutoffMs)) continue;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(rec)) continue;
    const type = str(rec.type);
    const sessionId = str(rec.sessionId);
    if (!isRead(type) || sessionId === null) continue;
    if (rec.isSidechain === true) continue;
    if (str(rec.entrypoint)?.startsWith("sdk-")) continue; // a script ran `claude -p` or the Agent SDK

    if (type === "permission-mode") {
      const m = str(rec.permissionMode);
      if (m === null) continue;
      // A switch before the first timestamped record is how a session often
      // starts; it waits and is attributed to that record.
      if (lastMode !== null && m !== lastMode) {
        if (lastTs === null) pendingModeChanges++;
        else events.push({ ts: lastTs, sessionId, kind: "mode_change" });
      }
      lastMode = m;
      continue;
    }

    const ts = Date.parse(str(rec.timestamp) ?? "");
    if (Number.isNaN(ts)) continue;
    lastTs = ts;
    const first = events.length;
    events.push({ ts, sessionId, kind: "activity" });
    for (; pendingModeChanges > 0; pendingModeChanges--) events.push({ ts, sessionId, kind: "mode_change" });

    const content = isObj(rec.message) ? rec.message.content : undefined;
    if (type === "user") {
      const blocks = Array.isArray(content) ? content : [];
      for (const b of blocks) {
        if (!isObj(b) || b.type !== "tool_result") continue;
        const t = firstText(b.content);
        if (t !== null && t.startsWith(REJECT_PREFIX)) events.push({ ts, sessionId, kind: "reject" });
        const toolUseId = str(b.tool_use_id);
        if (toolUseId !== null && askedIds.has(toolUseId)) events.push({ ts, sessionId, kind: "answer" });
      }
      const head = firstText(content);
      // Claude Code 2.1.280+ marks a message from another session `isMeta` (#226).
      const peer = isObj(rec.origin) && rec.origin.kind === "peer";
      if (head?.startsWith(INTERRUPT_PREFIX)) events.push({ ts, sessionId, kind: "interrupt" });
      else if (head !== null && (rec.isMeta !== true || peer) && rec.isCompactSummary !== true && !OUTPUT_MARKERS.some((marker) => head.startsWith(marker))) {
        if (peer || rec.promptSource === "system" || AGENT_MARKERS.some((marker) => head.startsWith(marker))) events.push({ ts, sessionId, kind: "report" });
        else events.push({ ts, sessionId, kind: "prompt" });
      }
    } else {
      const blocks = Array.isArray(content) ? content : [];
      for (const b of blocks) {
        if (!isObj(b) || b.type !== "tool_use") continue;
        if (b.name !== QUESTION_TOOL && b.name !== PLAN_TOOL) continue;
        events.push({ ts, sessionId, kind: b.name === QUESTION_TOOL ? "question" : "plan_review" });
        const id = str(b.id);
        if (id !== null) askedIds.add(id);
      }
      // A response of only tool_use blocks is not text the human reads and carries
      // no output tokens. A count must be a finite non-negative integer: `1e309`
      // parses to Infinity, and a day once summed to NaN.
      const requestId = str(rec.requestId);
      const usage = isObj(rec.message) ? rec.message.usage : undefined;
      const outputTokens = isObj(usage) ? usage.output_tokens : undefined;
      const tokens = typeof outputTokens === "number" && Number.isSafeInteger(outputTokens) && outputTokens >= 0 ? outputTokens : null;
      const hasText = blocks.some((b) => isObj(b) && b.type === "text");
      if (requestId !== null && tokens !== null && hasText && !seenRequestIds.has(requestId)) {
        seenRequestIds.add(requestId);
        events.push({ ts, sessionId, kind: "output", tokens });
      }
    }
    if (rec.sessionKind === "bg") for (let i = first; i < events.length; i++) if (events[i]!.kind !== "mode_change") events[i]!.bg = true;
  }
  return { events, ...(atLastLine ?? soFar()) };
}
