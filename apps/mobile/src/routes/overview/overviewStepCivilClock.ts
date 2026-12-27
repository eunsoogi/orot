import {
  dateKey,
  dayFormatter,
  dayStart,
  shiftDate,
} from '../../healthEvidence/healthContext/calendarDate';
import { civilTimeFormatter } from '../../i18n/civilTime';

export const stepCivilDayMs = 86_400_000;

/** Match the comparison's real local wall clock, not an assumed UTC offset. */
export function sameTimeStepClockMatches(
  timeZone: string,
  current: number,
  prior: number,
) {
  const clock = civilTimeFormatter('en-GB', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return clock.format(current) === clock.format(prior);
}

/** The comparator is absent all day if yesterday was not 24 hours. On a
 * today's DST transition, clock equality itself can retire with no packet.
 * Pin the exact changed second (IANA transitions are whole-second events). */
export function overviewStepCivilClock(timeZone: string, now: number) {
  const day = dayFormatter(timeZone);
  const date = dateKey(day, now);
  const start = dayStart(date, day);
  const end = dayStart(shiftDate(date, 1), day);
  const prior = dayStart(shiftDate(date, -1), day);
  const priorMatches =
    start - prior === stepCivilDayMs &&
    sameTimeStepClockMatches(timeZone, now, now - stepCivilDayMs);
  let transition: number | undefined;
  // The prior full day remains on its original offset. In a transition day,
  // bisect the first loss of equality when the current clock still matches.
  if (priorMatches && end - start !== stepCivilDayMs) {
    let low = now;
    let high = Math.min(end - 1, start + stepCivilDayMs);
    const matches = (instant: number) =>
      instant < start + stepCivilDayMs &&
      sameTimeStepClockMatches(timeZone, instant, instant - stepCivilDayMs);
    if (!matches(high)) {
      while (high - low > 1) {
        const probe = Math.floor((low + high) / 2);
        if (matches(probe)) low = probe;
        else high = probe;
      }
      transition = high;
    }
  }
  return { start, end, prior, priorMatches, transition };
}
