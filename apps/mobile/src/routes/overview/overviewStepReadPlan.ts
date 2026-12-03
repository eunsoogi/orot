import { overviewMetricWindow } from './overviewMetricWindow';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';

export type OverviewStepReadPlan = Omit<OverviewChartHealthContext, 'sleep'>;

/** Record only the Steps inputs used by the later protected chart read.
 * This is not authority: callers must retain the admitting chart's proof.
 */
export function makeOverviewStepReadPlan(
  report: OverviewChartHealthContext,
): OverviewStepReadPlan {
  const quantities = report.quantities.filter(
    item => item.concept === 'step_count' && item.unit === 'count',
  );
  // Even an empty series can have a packet that started before the window.
  return {
    window: report.window,
    days: report.days,
    limitations: report.limitations,
    quantities: quantities.map(item => ({ ...item, days: [] })),
  };
}

/** Compare the civil chart period, not the moving wall-clock upper instant. */
export function overviewStepReadWindowCurrent(
  plan: OverviewStepReadPlan,
  current: () => ReturnType<typeof overviewMetricWindow> = () =>
    overviewMetricWindow(new Date()),
) {
  const now = current();
  return (
    now.timeZone === plan.window.timeZone &&
    now.fromInclusive === plan.window.fromInclusive
  );
}
