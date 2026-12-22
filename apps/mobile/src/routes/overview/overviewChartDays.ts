import { calendarDateKeyFromFormattedParts } from '@orot/domain';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { civilTimeFormatter } from '../../i18n/civilTime';

/** The last `count` local days ending today. Today stays visible (partial)
 * even when the report window ends exactly at its start. */
export function overviewChartDays(
  report: Pick<OverviewChartHealthContext, 'days' | 'window'>,
  count: number,
): readonly { readonly date: string; readonly partial: boolean }[] {
  const currentParts = civilTimeFormatter('en-CA', {
    timeZone: report.window.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(report.window.toExclusive));
  const part = (name: string) =>
    currentParts.find(item => item.type === name)!.value;
  const today = calendarDateKeyFromFormattedParts(
    part('year'),
    part('month'),
    part('day'),
  );
  const chartDays =
    report.days.at(-1)?.date === today
      ? report.days
      : [...report.days, { date: today, partial: true }];
  return chartDays.slice(-count);
}
