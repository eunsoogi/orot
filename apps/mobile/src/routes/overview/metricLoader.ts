import {
  observeColdOverviewGroup as group,
  traceColdOverviewChart,
} from '../../appEntry/coldOverviewGroups';
import { bindOverviewComparisonSource } from './overviewComparisonSource';
import { makeOverviewStepReadPlan } from './overviewStepReadPlan';
import { overviewMetricSourceNames } from './overviewMetricSourceNames';
import { readOverviewMetricSourceNames } from './readOverviewMetricSourceNames';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import { overviewMetricWindow } from './overviewMetricWindow';
import { readOverviewSleepEpisode } from './readOverviewSleepEpisode';
import { t } from '../../i18n';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { healthObservationIntervals } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { readOverviewMetricSnapshot } from './metricReadCancellation';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { readOverviewBodyMassChartHealthContext } from './readOverviewBodyMassChartHealthContext';
import { readOverviewScopedQuantityChartHealthContext } from './readOverviewScopedQuantityChartHealthContext';
import {
  isOverviewDerivedHeartRate,
  overviewMetrics,
  type OverviewMetric,
} from './metricSelection';
import { projectOverviewDerivedHeartRate } from './overviewDerivedHeartRate';
import {
  overviewQuantityConcept,
  overviewQuantityUnit,
} from './overviewQuantityMetric';
import { readOverviewBloodPressure } from './readOverviewBloodPressure';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
  type OverviewMetricProjection,
} from './metricProjection';
export { overviewMetricWindow } from './overviewMetricWindow';
/** Local-only snapshot: aggregate and source metadata share one transaction. */
export async function loadOverviewMetrics(
  database: SqlDatabase,
  now = new Date(),
  signal?: AbortSignal,
  selection: readonly OverviewMetric[] = [],
) {
  if (signal?.aborted) throw new Error('Overview metric read was cancelled.');
  await database.execute('PRAGMA temp_store = MEMORY');
  return readOverviewMetricSnapshot(database, signal, tx =>
    projectOverviewMetricSnapshot(tx, now, selection),
  );
}
/** Use the same chart SQL on either owner; this projection never sets up a database. */
export async function projectOverviewMetricSnapshot(
  tx: SqlExecutor,
  now: Date,
  selection: readonly OverviewMetric[] = [],
  chartReport?: Awaited<ReturnType<typeof readOverviewChartHealthContext>>,
  presentation?: 'overview-display',
  scope?: 'sleep' | 'bodyMass' | 'workouts',
) {
  const window = overviewMetricWindow(now);
  const sleepOnly = scope === 'sleep';
  const results: Partial<Record<OverviewMetric, OverviewMetricProjection>> = {};
  const report =
    chartReport ??
    (await (scope === 'bodyMass'
      ? readOverviewBodyMassChartHealthContext(tx, window)
      : scope === 'workouts'
        ? readOverviewScopedQuantityChartHealthContext(
            tx,
            window,
            'overview-workouts',
          )
        : readOverviewChartHealthContext(
            tx,
            window,
            presentation,
            sleepOnly,
            traceColdOverviewChart(),
          )));
  const quantityTruncated = report.limitations.includes(
    'quantity_sensor_series_limit_reached',
  );
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const end = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.endedAt')",
  );
  const names = await group('sources', () =>
    readOverviewMetricSourceNames(tx, window, scope),
  );
  const complete = report.days.filter(day => !day.partial);
  const previous = complete.slice(-14, -7);
  const recent = complete.slice(-7);
  const asleepDates = new Set(
    report.sleep.filter(day => day.asleepSeconds > 0).map(day => day.date),
  );
  let sleepSourcesCompatible = false;
  // Source compatibility can affect only a comparison with sleep in both weeks.
  if (
    complete.length >= 14 &&
    previous.some(day => asleepDates.has(day.date)) &&
    recent.some(day => asleepDates.has(day.date))
  ) {
    const sources = await group('sleep', async () =>
      tx.execute(
        `SELECT DISTINCT w.period, json_extract(r.payload_json, '$.provenance.source.sourceIdentifier') AS identifier,
        COALESCE(json_extract(r.payload_json, '$.provenance.source.productType'), json_extract(r.payload_json, '$.provenance.source.device.model'), '') AS device
       FROM ${await healthObservationIntervals(tx)} JOIN (SELECT 'previous' AS period, ? AS start_key, ? AS end_key UNION ALL SELECT 'recent', ?, ?) w
       WHERE ${at} < w.end_key AND ${end} > w.start_key
         AND ${currentEvidenceCondition('health_observation')}
         AND ${overviewAsleepIntervalCondition}`,
        [
          previous[0]!.fromInclusive,
          previous.at(-1)!.toExclusive,
          recent[0]!.fromInclusive,
          recent.at(-1)!.toExclusive,
        ].map(localQueryTimestampKey),
      ),
    );
    const sourceSet = (period: string) =>
      sources.rows
        .filter(row => row.period === period)
        .map(row =>
          typeof row.identifier === 'string' && row.identifier
            ? `${row.identifier}\u0000${row.device}`
            : '',
        )
        .sort();
    const before = sourceSet('previous');
    const after = sourceSet('recent');
    sleepSourcesCompatible =
      before.length > 0 &&
      !before.includes('') &&
      JSON.stringify(before) === JSON.stringify(after);
  }
  for (const metric of scope ? [scope] : overviewMetrics) {
    if (isOverviewDerivedHeartRate(metric)) {
      if (selection.includes(metric)) {
        const derived = await group('heartRate', () =>
          projectOverviewDerivedHeartRate(
            tx,
            report,
            metric,
            undefined,
            presentation,
          ),
        );
        if (derived) results[metric] = derived;
      }
      continue;
    }
    if (metric === 'bloodPressure') continue;
    const concept = overviewQuantityConcept[metric];
    const unit = overviewQuantityUnit[metric];
    const series = selectOverviewQuantitySeries(
      report,
      metric,
      concept,
      unit,
      presentation,
    );
    const combinedOrdinary = series?.source === 'ordinary-heart-rate-display';
    const contributingSensors = series?.contributors ?? [series?.source];
    const includesSensor = (sensor: unknown) =>
      metric === 'workouts' ||
      (typeof sensor === 'string' &&
        (combinedOrdinary || contributingSensors.includes(sensor)));
    const matching = names.rows.filter(row =>
      metric === 'sleep'
        ? row.concept === 'sleep' ||
          row.concept === 'hkcategorytypeidentifiersleepanalysis'
        : (row.concept === concept ||
            (metric === 'bodyMass' && row.concept === 'weight')) &&
          row.unit === unit &&
          includesSensor(row.sensor),
    );
    const sourceNames = overviewMetricSourceNames(matching);
    const sleepTime =
      matching
        .map(row => row.measured_at)
        .filter((time): time is string => typeof time === 'string')
        .sort((a, b) => Date.parse(a) - Date.parse(b))
        .at(-1) ?? null;
    const result = projectOverviewMetric(
      report,
      metric,
      sourceNames.join(', ') || t('overview.sourceUnknown'),
      sleepTime,
      presentation,
    );
    const incompatibleQuantity =
      metric !== 'sleep' &&
      (!matching.length ||
        matching.some(
          row => typeof row.identifier !== 'string' || !row.identifier,
        ) ||
        names.rows.some(
          row =>
            (row.concept === concept ||
              (metric === 'bodyMass' && row.concept === 'weight')) &&
            !combinedOrdinary &&
            includesSensor(row.sensor) &&
            row.unit !== unit,
        ));
    if (result) {
      const sleepEpisode =
        metric === 'sleep' && sleepTime && selection.includes('sleep')
          ? await group('sleep', () =>
              readOverviewSleepEpisode(
                tx,
                sleepTime,
                window,
                undefined,
                presentation,
              ),
            )
          : undefined;
      const projection = sleepEpisode ? { ...result, sleepEpisode } : result;
      results[metric] =
        (metric === 'sleep' && !sleepSourcesCompatible) || incompatibleQuantity
          ? { ...projection, comparison: null }
          : projection;
    }
  }
  const { bloodPressure, ...bloodPressureEmpty } = selection.includes(
    'bloodPressure',
  )
    ? await group('bloodPressure', () =>
        readOverviewBloodPressure(tx, report, window),
      )
    : {};
  if (bloodPressure) results.bloodPressure = bloodPressure;
  for (const metric of Object.values(results))
    bindOverviewComparisonSource(tx, metric);
  return {
    metrics: results,
    quantityTruncated,
    ...bloodPressureEmpty,
    ...(presentation && selection.includes('steps')
      ? { deferredSteps: makeOverviewStepReadPlan(report) }
      : {}),
  };
}
