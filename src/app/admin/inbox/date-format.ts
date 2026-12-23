// UTC so the time doesn't depend on the server's time zone.
const format = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** "Dec 23, 10:42 UTC". */
export const formatTime = (date: Date) => `${format.format(date)} UTC`;
