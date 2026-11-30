import {
  createRecordRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { readOverviewMetricSnapshot } from './metricReadCancellation';
import {
  loadOverviewMetricSelectionProof,
  loadStoredOverviewWidgetSelection,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
  snapshotOverviewMetricSelection,
} from './metricSelection';

export type SelectedOverviewSnapshot = {
  selection: OverviewMetricChoice[];
  widgets?: OverviewWidgetChoice[];
  workoutChoiceWitness?: string | null;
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

/** Selection and chart values must describe the same guarded snapshot. */
export async function readSelectedOverviewProjection(
  tx: SqlExecutor,
  now: Date,
): Promise<SelectedOverviewSnapshot> {
  const preferences = overviewPreferenceRepository(tx);
  const { selection, witness } =
    await loadOverviewMetricSelectionProof(preferences);
  const widgets = await loadStoredOverviewWidgetSelection(
    preferences,
    selection,
  );
  return {
    selection,
    ...(widgets ? { widgets } : {}),
    workoutChoiceWitness: witness,
    chart: await projectOverviewMetricSnapshot(
      tx,
      now,
      snapshotOverviewMetricSelection(selection),
    ),
  };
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
    tx => readSelectedOverviewProjection(tx, now),
    true,
  );
}
