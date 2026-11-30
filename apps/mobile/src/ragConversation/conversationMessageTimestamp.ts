/** Format an original message instant in the viewer's locale and time zone.
 * Recency is elapsed time, not a change of calendar day; future clock-skewed
 * timestamps remain time-only until they become at least 24 hours old. */
export function conversationMessageTimestamp(
  timestamp: string,
  now = Date.now(),
  locale?: string,
  timeZone?: string,
): string | undefined {
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) return undefined;
  const recent = now - instant.getTime() < 24 * 60 * 60 * 1000;
  return new Intl.DateTimeFormat(locale, {
    ...(recent
      ? { hour: 'numeric', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' }),
    ...(timeZone ? { timeZone } : {}),
  }).format(instant);
}
