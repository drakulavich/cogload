const WEEK_MS = 7 * 24 * 60 * 60_000;

// Monday 00:00 in local time, as the band shows clock times.
export const weekStart = (now: number): number => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};

export const keptAfter = (now: number): number => now - WEEK_MS;
