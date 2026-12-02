export type Hours = { from: number; until: number; end: string } | null;

const minutesOf = (v: unknown): number | null => (typeof v === "string" && /^\d\d:\d\d$/.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : null);

export const hoursOf = (options: Readonly<Record<string, unknown>>): Hours => {
  const from = minutesOf(options.activeFrom);
  const until = minutesOf(options.activeUntil);
  return from === null || until === null ? null : { from, until, end: options.activeUntil as string };
};

export const missingOf = (options: Readonly<Record<string, unknown>>): string | null => {
  const from = minutesOf(options.activeFrom);
  const until = minutesOf(options.activeUntil);
  if (from !== null && until === null) return "an end";
  if (from === null && until !== null) return "a start";
  return null;
};

// The start of the off period that holds now, on the local clock, or null inside the active hours.
export const offSince = (hours: Hours, now: number): number | null => {
  if (hours === null) return null;
  const d = new Date(now);
  const t = d.getHours() * 60 + d.getMinutes();
  const { from, until } = hours;
  if (from < until ? t >= from && t < until : t >= from || t < until) return null;
  d.setHours(Math.floor(until / 60), until % 60, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
};
