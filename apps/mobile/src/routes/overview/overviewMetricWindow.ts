import { deviceTimeZone } from '../../i18n/civilTime';

/** The calendar window includes fourteen completed days and today's partial day, including DST changes. */
export function overviewMetricWindow(now: Date) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 14);
  return {
    fromInclusive: start.toISOString(),
    toExclusive: now.toISOString(),
    timeZone: deviceTimeZone(),
  };
}
