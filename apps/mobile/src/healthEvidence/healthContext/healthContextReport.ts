import { healthSleepAwakeConflict } from './observationSemantics';
import { readTypedHeartRateContext } from './typedHeartRateContext';
import { observeReportAggregateSql } from './reportCalculationDiagnostic';
import type { SqlExecutor } from '@orot/storage';
import { readHealthContextGeneration } from './generation';
import { readHealthQuantityContext } from './quantityQuery';
import { addHeartRateActivityContext } from './heartRateActivity';
import type { AcquireHeartWorkoutPrefix } from './heartWorkoutPrefix';
import { readHealthMedicationContext } from './medicationQuery';
import { readDoseHistory } from './doseHistoryQuery';
import { readHealthSleepContext } from './sleepQuery';
import { readHealthSymptomContext } from './symptomQuery';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
  HealthQuantityDay,
  HealthQuantitySeries,
} from './types';
import { HEALTH_CONTEXT_TOPICS } from './types';
import { traceHealthContext, type HealthContextTrace } from './trace';
import type { measureHistoryValidationCost } from '../../providers/conversationHistoryDiagnostic';
import {
  withHealthContextCalendar,
  type HealthContextCalendarScope,
} from './calendarReadScope';
type ChartQuantitySeries = Omit<HealthQuantitySeries, 'days'> & {
  readonly days: readonly Omit<HealthQuantityDay, 'activityContext'>[];
};

export type OverviewChartHealthContext = Pick<
  HealthContextReport,
  'window' | 'days' | 'sleep' | 'limitations'
> & { readonly quantities: readonly ChartQuantitySeries[] };

type ReportInputs = [
  executor: SqlExecutor,
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  signal?: AbortSignal,
  trace?: HealthContextTrace,
  diagnosticOwner?: object,
  calendarScope?: HealthContextCalendarScope,
  restorationWorkspace?: {
    acquireHeartPrefix?: AcquireHeartWorkoutPrefix;
    indexedQuantity?: (
      calendarDays: number,
      family: 'all' | 'measurements' | 'activity',
    ) => Promise<boolean>;
    measureCost?: typeof measureHistoryValidationCost;
  },
  preparedCalendar?: {
    readonly days: HealthContextReport['days'];
    readonly timestampKeys: string;
  },
  quantitySource?: 'stored-days',
];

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

async function readHealthContextParts(
  purpose: 'full' | 'overviewCharts' | 'overview-display',
  [
    executor,
    window,
    topics,
    signal,
    trace,
    diagnosticOwner,
    calendarScope,
    restorationWorkspace,
    preparedCalendar,
    quantitySource,
  ]: ReportInputs,
): Promise<(selected: ReadonlySet<HealthContextTopic>) => HealthContextReport> {
  return withHealthContextCalendar(calendarScope, async calendar => {
    executor = observeReportAggregateSql(executor, diagnosticOwner);
    if (signal?.aborted) throw new Error('Health context was cancelled.');
    if (
      !topics.length ||
      topics.some(topic => !HEALTH_CONTEXT_TOPICS.includes(topic))
    )
      throw new RangeError('Invalid health context topics.');
    if (window.typedHeartRateCategory !== undefined) {
      if (
        purpose !== 'full' ||
        topics.length !== 1 ||
        topics[0] !== 'measurements'
      )
        throw new RangeError(
          'Typed heart rate requires a dedicated measurement scope.',
        );
      const typed = await readTypedHeartRateContext(executor, window, signal);
      return () => typed;
    }
    if (!preparedCalendar) trace?.('calendar', 'started');
    const days =
      preparedCalendar?.days ??
      (restorationWorkspace?.measureCost
        ? restorationWorkspace.measureCost('artifact_report_calendar', () =>
            calendar.read(window),
          )
        : calendar.read(window));
    if (!preparedCalendar) trace?.('calendar', 'completed');
    const selected = new Set(topics);
    const quantities =
      selected.has('measurements') || selected.has('activity')
        ? await traceHealthContext(trace, 'quantities', async () => {
            const family =
              selected.has('activity') && selected.has('measurements')
                ? 'all'
                : selected.has('activity')
                  ? 'activity'
                  : 'measurements';
            const indexed = restorationWorkspace?.indexedQuantity
              ? await restorationWorkspace.indexedQuantity(days.length, family)
              : Boolean(restorationWorkspace);
            const result = await readHealthQuantityContext(
              executor,
              days,
              signal,
              family,
              window.dataAvailableThrough,
              indexed,
              preparedCalendar?.timestampKeys,
              purpose !== 'full'
                ? purpose
                : quantitySource === 'stored-days'
                  ? { timeZone: window.timeZone }
                  : undefined,
            );
            if (purpose !== 'full') return result;
            return {
              ...result,
              series: await addHeartRateActivityContext(
                executor,
                days,
                result.series,
                signal,
                window.dataAvailableThrough,
                restorationWorkspace?.acquireHeartPrefix,
                preparedCalendar?.timestampKeys,
                quantitySource === 'stored-days' ? window.timeZone : undefined,
              ),
            };
          })
        : { series: [], truncated: false };
    const medications = selected.has('medications')
      ? await traceHealthContext(trace, 'medications', () =>
          readHealthMedicationContext(executor, window, signal, calendar),
        )
      : { medications: [], truncated: false };
    const sleep = selected.has('sleep')
      ? await traceHealthContext(trace, 'sleep', () =>
          readHealthSleepContext(
            executor,
            days,
            signal,
            window.dataAvailableThrough,
            purpose === 'overview-display',
          ),
        )
      : { days: [], unsupportedCategories: false };
    const symptoms = selected.has('symptoms')
      ? await traceHealthContext(trace, 'symptoms', () =>
          readHealthSymptomContext(executor, days, window.dataAvailableThrough),
        )
      : { entryCount: 0, recordedDays: 0, latest: [] };
    if (signal?.aborted) throw new Error('Health context was cancelled.');
    const doseHistory =
      selected.has('medications') && window.doseHistory
        ? await readDoseHistory(executor, window)
        : undefined;
    const generation = await readHealthContextGeneration(executor);
    // Each report keeps only its selected topics. A topic that was read for a
    // neighbor contributes nothing, so one read yields per-topic reports equal
    // to separate single-topic reads of the same snapshot.
    return report => ({
      window,
      days,
      quantities: quantities.series.filter(series =>
        series.concept === 'step_count' || series.concept === 'workout_duration'
          ? report.has('activity')
          : report.has('measurements'),
      ),
      medications: report.has('medications') ? medications.medications : [],
      ...(report.has('medications') && doseHistory ? { doseHistory } : {}),
      sleep: report.has('sleep') ? sleep.days : [],
      symptoms: report.has('symptoms')
        ? symptoms
        : { entryCount: 0, recordedDays: 0, latest: [] },
      limitations: [
        ...(quantities.truncated &&
        (report.has('measurements') || report.has('activity'))
          ? ['quantity_sensor_series_limit_reached']
          : []),
        ...(medications.truncated && report.has('medications')
          ? ['medication_catalog_limit_reached']
          : []),
        ...(report.has('sleep') &&
        'awakeConflict' in sleep &&
        sleep.awakeConflict
          ? [healthSleepAwakeConflict]
          : []),
        ...(report.has('sleep') && sleep.unsupportedCategories
          ? ['unsupported_sleep_categories_excluded_from_duration']
          : []),
      ],
      ...generation,
    });
  });
}
