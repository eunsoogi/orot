import type { OverviewPointCommitReceipt } from './overviewPointCommits';
import { overviewMetricWindow } from './overviewMetricWindow';
import type { OverviewSleepCommitReceipt } from './overviewSleepCommits';
import {
  captureDefaultOverviewClock,
  type OverviewClockWitness,
} from './overviewDefaultClockWitness';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import {
  readStoredWorkoutAnswer,
  type OverviewWorkoutAnswer,
} from './overviewWorkoutAnswer';
import {
  readStoredFirstDisplay,
  type StoredFirstDisplay,
} from './storedFirstDisplay';
import {
  createRecordRepository,
  type SqlDatabase,
  type SqlExecutor,
  type SyncCheckpoint,
} from '@orot/storage';
import { observeColdOverviewGroup as group } from '../../appEntry/coldOverviewGroups';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { readOverviewMetricSnapshot } from './metricReadCancellation';
import {
  loadOverviewMetricSelectionProof,
  loadStoredOverviewWidgetSelection,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
  metricSelectionKey,
  widgetSelectionKey,
  snapshotOverviewMetricSelection,
} from './metricSelection';

export type SelectedOverviewSnapshot = {
  selection: OverviewMetricChoice[];
  widgets?: OverviewWidgetChoice[];
  workoutChoiceWitness?: string | null;
  clock?: OverviewClockWitness;
  sleepCommits?: OverviewSleepCommitReceipt | undefined;
  stepsScope?: string;
  pointCommits?: OverviewPointCommitReceipt | undefined;
  settledSteps?: 'partial-empty' | 'unavailable';
  /** The stored answer of the workout heart rate row; `stale` is to delete. */
  workoutAnswer?: OverviewWorkoutAnswer | 'stale';
  /** The first display of the parts beside the charts. */
  beside?: StoredFirstDisplay;
  chart: Awaited<ReturnType<typeof projectOverviewMetricSnapshot>>;
};

function overviewPreferenceRepository(tx: SqlExecutor) {
  const preferences = createRecordRepository({
    execute: tx.execute,
    async transaction() {
      throw new Error('Overview preference snapshot is read-only.');
    },
  });
  return preferences;
}

export function readOverviewPreferenceProof(tx: SqlExecutor) {
  return loadOverviewMetricSelectionProof(overviewPreferenceRepository(tx));
}

/** Read the two independent preference keys in one exact snapshot dispatch.
 * Keep both existing decoders; ordering reconciliation still follows metric validation. */
async function snapshotOverviewPreferences(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    'SELECT checkpoint_key, value, updated_at FROM healthkit_sync_checkpoints WHERE checkpoint_key IN (?, ?)',
    [metricSelectionKey, widgetSelectionKey],
  );
  return {
    async getSyncCheckpoint(key: string): Promise<SyncCheckpoint | null> {
      const row = rows.find(candidate => candidate.checkpoint_key === key);
      if (!row) return null;
      if (typeof row.value !== 'string' || typeof row.updated_at !== 'string')
        throw new Error('A stored HealthKit sync checkpoint is invalid.');
      return { key, value: row.value, updatedAt: row.updated_at };
    },
  };
}

/** Everything the first frame draws from storage, in one guarded snapshot:
 * the selected charts, the stored answer of the workout heart rate row and what
 * the parts beside the charts show. */
export async function readStoredOverview(
  tx: SqlExecutor,
  now: Date,
  settleSteps = false,
): Promise<SelectedOverviewSnapshot> {
  const snapshot = await readSelectedOverviewProjection(tx, now, settleSteps);
  const workoutAnswer = await group('workoutAnswer', () =>
    readStoredWorkoutAnswer(tx, now),
  );
  return {
    ...snapshot,
    ...(workoutAnswer ? { workoutAnswer } : {}),
    ...(settleSteps
      ? {
          beside: await group('besideCharts', () =>
            readStoredFirstDisplay(tx, now),
          ),
        }
      : {}),
  };
}

/** Selection and chart values must describe the same guarded snapshot. */
export async function readSelectedOverviewProjection(
  tx: SqlExecutor,
  now: Date,
  settleSteps = false,
): Promise<SelectedOverviewSnapshot> {
  const preferences = await snapshotOverviewPreferences(tx);
  const { selection, witness } =
    await loadOverviewMetricSelectionProof(preferences);
  const widgets = await loadStoredOverviewWidgetSelection(
    preferences,
    selection,
  );
  const chart = await projectOverviewMetricSnapshot(
    tx,
    now,
    snapshotOverviewMetricSelection(selection),
    undefined,
    'overview-display',
  );
  const clock = await group('clocks', () =>
    captureDefaultOverviewClock(tx, now, selection),
  );
  const snapshot = {
    selection,
    ...(clock ? { clock } : {}),
    ...(widgets ? { widgets } : {}),
    workoutChoiceWitness: witness,
    chart,
  };
  if (!settleSteps || !chart.deferredSteps) return snapshot;
  // On first display or a silent commit, present all selected local values
  // together. A failed Steps projection is distinct from a verified empty day.
  const { deferredSteps, ...settledChart } = chart;
  const { fromInclusive, timeZone } = deferredSteps.window;
  const stepsScope = await overviewStepsScope(
    preferences,
    { fromInclusive, timeZone },
    selection,
    widgets,
    witness,
  );
  const metrics = { ...settledChart.metrics };
  delete metrics.steps;
  try {
    const steps = await group('steps', () =>
      projectOverviewDisplaySteps(tx, deferredSteps),
    );
    if (steps && steps !== 'partial-empty') metrics.steps = steps;
    return {
      ...snapshot,
      stepsScope,
      chart: { ...settledChart, metrics },
      ...(steps === 'partial-empty' ? { settledSteps: steps } : {}),
    };
  } catch {
    return {
      ...snapshot,
      stepsScope,
      chart: { ...settledChart, metrics },
      settledSteps: 'unavailable',
    };
  }
}

async function overviewStepsScope(
  preferences: Awaited<ReturnType<typeof snapshotOverviewPreferences>>,
  window: Pick<
    ReturnType<typeof overviewMetricWindow>,
    'fromInclusive' | 'timeZone'
  >,
  selection: readonly OverviewMetricChoice[],
  widgets: readonly OverviewWidgetChoice[] | undefined,
  witness: string | null,
) {
  const revision = await preferences.getSyncCheckpoint(widgetSelectionKey);
  return JSON.stringify([
    window.fromInclusive,
    window.timeZone,
    selection,
    widgets,
    witness,
    revision?.updatedAt,
    revision?.value,
  ]);
}

/** Re-use the full display's exact chart and widget preferences on the same DB snapshot. */
export async function readOverviewStepsScope(tx: SqlExecutor, now: Date) {
  const preferences = await snapshotOverviewPreferences(tx);
  const { selection, witness } =
    await loadOverviewMetricSelectionProof(preferences);
  if (!selection.includes('steps')) return;
  const widgets = await loadStoredOverviewWidgetSelection(
    preferences,
    selection,
  );
  return overviewStepsScope(
    preferences,
    overviewMetricWindow(now),
    selection,
    widgets,
    witness,
  );
}

export async function loadSelectedOverviewSnapshot(
  database: SqlDatabase,
  now: Date,
  signal: AbortSignal,
): Promise<SelectedOverviewSnapshot> {
  if (signal.aborted) throw new Error('Overview metric read was cancelled.');
  // TEMP storage is connection-local. Check its actual configuration without
  // resubmitting a writer-classified setter on every warm fallback.
  const memoryOnly = await database
    .execute('SELECT temp_store FROM pragma_temp_store')
    .then(
      result => result.rows.length === 1 && result.rows[0]?.temp_store === 2,
    )
    .catch(() => false);
  if (signal.aborted) throw new Error('Overview metric read was cancelled.');
  if (!memoryOnly) await database.execute('PRAGMA temp_store = MEMORY');
  return readOverviewMetricSnapshot(
    database,
    signal,
    tx => readStoredOverview(tx, now),
    true,
  );
}
