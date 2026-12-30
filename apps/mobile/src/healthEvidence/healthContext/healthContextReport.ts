import type { SqlExecutor } from '@orot/storage';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
  HealthQuantityDay,
  HealthQuantitySeries,
} from './types';
import {
  readHealthContextParts,
  type ReportInputs,
} from './healthContextReportParts';
import type { HealthContextTrace } from './trace';
type ChartQuantitySeries = Omit<HealthQuantitySeries, 'days'> & {
  readonly days: readonly Omit<HealthQuantityDay, 'activityContext'>[];
};

export type OverviewChartHealthContext = Pick<
  HealthContextReport,
  'window' | 'days' | 'sleep' | 'limitations'
> & { readonly quantities: readonly ChartQuantitySeries[] };

/** Local chart values do not display per-sample workout-overlap groups. Read them
 * from the same aggregate snapshot without calculating that AI-only context. */
export function readOverviewChartHealthContext(
  executor: SqlExecutor,
  window: HealthContextWindow,
  presentation?: 'overview-display',
  sleepOnly = false,
  trace?: HealthContextTrace,
): Promise<OverviewChartHealthContext> {
  const topics: HealthContextTopic[] = ['sleep'];
  if (!sleepOnly) topics.unshift('measurements', 'activity');
  const inputs: ReportInputs = [executor, window, topics, undefined, trace];
  return readHealthContext(presentation ?? 'overviewCharts', ...inputs);
}

/** Reusable inside an existing transaction: no nested transactions, raw history transfer or implicit native reads. */
export function readHealthContextReport(
  ...inputs: ReportInputs
): Promise<HealthContextReport> {
  return readHealthContext('full', ...inputs);
}

/** Read several topics through one calendar, one quantity pass and one
 * generation read, then build each topic's report exactly as a single-topic
 * read of the same snapshot would. Reusable inside an existing transaction. */
export async function readHealthContextTopicReports(
  ...inputs: ReportInputs
): Promise<ReadonlyMap<HealthContextTopic, HealthContextReport>> {
  const build = await readHealthContextParts('full', inputs);
  return new Map(inputs[2].map(topic => [topic, build(new Set([topic]))]));
}

async function readHealthContext(
  purpose: 'full' | 'overviewCharts' | 'overview-display',
  ...inputs: ReportInputs
): Promise<HealthContextReport> {
  const build = await readHealthContextParts(purpose, inputs);
  return build(new Set(inputs[2]));
}
