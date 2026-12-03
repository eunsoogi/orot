import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewMetricWindow } from './overviewMetricWindow';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';

export type OverviewStepReadPlan = Omit<OverviewChartHealthContext, 'sleep'>;

/** Record only the Steps inputs used by the later protected chart read.
 * This is not authority: callers must retain the admitting chart's proof.
 */
export function makeOverviewStepReadPlan(
  report: OverviewChartHealthContext,
): OverviewStepReadPlan | undefined {
  const quantities = report.quantities.filter(
    item => item.concept === 'step_count' && item.unit === 'count',
  );
  // Overlap is possible even when the preferred and only tracker owns both packets.
  if (
    quantities.length < 2 &&
    !quantities.some(item => item.days.some(day => day.samples > 1))
  )
    return;
  return {
    window: report.window,
    days: report.days,
    limitations: report.limitations,
    quantities: quantities.map(item => ({ ...item, days: [] })),
  };
}

/** The original chart has already passed its own native protection check.
 * Missing optional continuity cannot upgrade its single-source amount to a
 * combined total or revoke that accepted display.
 */
export function partialOverviewStepSource(
  metric: OverviewMetricProjection | undefined,
) {
  if (!metric) return;
  return {
    ...metric,
    comparison: null,
    days: metric.days.map(day => ({ ...day, partial: true })),
  };
}

/** Only an optional proof actually attached at chart publication can start
 * asynchronous enrichment. No proof or a late detached proof leaves the
 * original admitted source available, explicitly partial.
 */
export function prepareOverviewStepHandoff(
  plan: OverviewStepReadPlan | undefined,
  legacy: OverviewMetricProjection | undefined,
  confirm: OverviewReadContinuity | undefined,
) {
  return {
    partial: plan ? partialOverviewStepSource(legacy) : undefined,
    read: plan && confirm ? { plan, confirm } : undefined,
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
