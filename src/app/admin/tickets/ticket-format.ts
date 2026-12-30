// UTC so the time doesn't depend on the server's time zone.
const clock = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/** "28 Dec, 18:36 UTC". */
export const formatChanged = (iso: string) =>
  `${clock.format(new Date(iso))} UTC`;

const relative = new Intl.RelativeTimeFormat("en-US");

/** "4 minutes ago", in the largest unit that fits. */
export function formatAge(from: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - from.getTime()) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return relative.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, "hour");
  return relative.format(-Math.floor(hours / 24), "day");
}

/** "80 s", "15 min", "3 h" or "2 d": short enough for a card. */
export function formatLag(seconds: number | null): string {
  if (seconds === null) return "None";
  if (seconds < 120) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}

/** "4 minutes", in the largest unit that fits. */
export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? unit(hours, "hour") : unit(Math.floor(hours / 24), "day");
}

const unit = (count: number, name: string) =>
  `${count} ${count === 1 ? name : `${name}s`}`;
