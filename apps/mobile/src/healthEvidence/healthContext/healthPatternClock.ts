/** One explicit civil timezone and clock projection for admission and answers. */
export function healthPatternClockFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function healthPatternClockMinute(
  format: Intl.DateTimeFormat,
  instant: string,
) {
  const parts = format.formatToParts(new Date(instant));
  const hours = Number(parts.find(part => part.type === 'hour')?.value);
  const minutes = Number(parts.find(part => part.type === 'minute')?.value);
  return hours * 60 + minutes;
}
