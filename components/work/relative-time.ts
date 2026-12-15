/** "due in 3 hours", "2 days ago": against a fixed `now` so server and client agree. */
export function relativeTo(iso: string, now: Date) {
  const diff = new Date(iso).getTime() - now.getTime();
  const future = diff > 0;
  const minutes = Math.round(Math.abs(diff) / 60_000);
  const phrase =
    minutes < 60
      ? `${minutes} min`
      : minutes < 48 * 60
        ? `${Math.round(minutes / 60)} h`
        : `${Math.round(minutes / 1440)} days`;
  return future ? `in ${phrase}` : `${phrase} ago`;
}

export function shortDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}
