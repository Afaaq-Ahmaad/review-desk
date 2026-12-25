/** "3 min", "2 h", "5 days". Short, because it stands in a column. */
export function shortDuration(seconds: number): string {
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

const DAY = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const MOMENT = new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

// All times are UTC, so that two people in different places read the same history.
export const formatDay = (iso: string): string => DAY.format(new Date(iso));
export const formatMoment = (iso: string): string => `${MOMENT.format(new Date(iso))} UTC`;
