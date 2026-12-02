export type RestEvent = "start" | "lift";
type Rest = { at: number; latest: number; isSkipped: boolean };
export type RestLog = { earliest: number; rests: { at: number; isSkipped: boolean }[] };

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

// What Date.prototype.toISOString prints, the milliseconds optional. Date.parse alone takes 2026-02-30 as 2 March.
export function instantOf(s: string): number | null {
  if (!INSTANT.test(s)) return null;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  const iso = new Date(ms).toISOString();
  return iso === s || iso === s.replace("Z", ".000Z") ? ms : null;
}

export const restLine = (event: RestEvent, at: number): string => `${JSON.stringify({ at: new Date(at).toISOString(), event })}\n`;

function eventOf(text: string): { at: number; event: RestEvent } | null {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null) return null;
  const { at, event } = o as { at?: unknown; event?: unknown };
  if (typeof at !== "string" || (event !== "start" && event !== "lift")) return null;
  const ms = instantOf(at);
  return ms === null ? null : { at: ms, event };
}

// Sorted by time, not by line order: two sessions' unawaited writes land in either order.
export function restsOf(text: string, gapMs: number): RestLog | null {
  const events = text
    .split("\n")
    .map(eventOf)
    .filter((e) => e !== null)
    .sort((a, b) => a.at - b.at || (a.event === b.event ? 0 : a.event === "start" ? -1 : 1));
  if (events.length === 0) return null;
  const rests: Rest[] = [];
  for (const e of events) {
    const last = rests.at(-1);
    const isNear = last !== undefined && e.at - last.latest < gapMs;
    if (e.event === "start" && isNear) last.latest = e.at;
    else if (e.event === "start") rests.push({ at: e.at, latest: e.at, isSkipped: false });
    else if (isNear) last.isSkipped = true;
  }
  return { earliest: events[0]!.at, rests: rests.map(({ at, isSkipped }) => ({ at, isSkipped })) };
}
