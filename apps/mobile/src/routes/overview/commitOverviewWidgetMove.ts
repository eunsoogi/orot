import type { RecordRepository } from '@orot/storage';
import {
  isOverviewArtifactChoice,
  isOverviewSnapshotMetric,
  loadOverviewWidgetSelection,
  metricSelectionKey,
  saveOverviewWidgetSelection,
  widgetSelectionKey,
  type OverviewWidgetChoice,
} from './metricSelection';

const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

export async function captureOverviewWidgetOrder(repository: RecordRepository) {
  const capture = new Map<
    string,
    Awaited<ReturnType<RecordRepository['getSyncCheckpoint']>>
  >();
  for (const key of [metricSelectionKey, widgetSelectionKey])
    capture.set(key, await repository.getSyncCheckpoint(key));
  return capture;
}
type Capture = Awaited<ReturnType<typeof captureOverviewWidgetOrder>>;

/** Existing widget writer, with an extra compare-and-swap against the exact
 * checkpoint bytes shown on this route. A move cannot resurrect a hidden report. */
export async function commitOverviewWidgetMove(
  repository: RecordRepository,
  captured: readonly OverviewWidgetChoice[],
  from: number,
  to: number,
  current: () => boolean,
  capture: Capture,
) {
  if (!current() || from === to || !captured[from] || !captured[to])
    return false;
  const readCaptured = {
    getSyncCheckpoint: async (key: string) => capture.get(key) ?? null,
  };
  const full = await loadOverviewWidgetSelection(readCaptured);
  const visible = full.filter(
    widget =>
      !isOverviewArtifactChoice(widget) && isOverviewSnapshotMetric(widget),
  );
  if (!current() || !same(visible, captured)) return false;
  const order = [...visible];
  order.splice(to, 0, order.splice(from, 1)[0]!);
  let index = 0;
  const next = full.map(widget =>
    !isOverviewArtifactChoice(widget) && isOverviewSnapshotMetric(widget)
      ? order[index++]!
      : widget,
  );
  await saveOverviewWidgetSelection(
    {
      ...readCaptured,
      transaction: operation =>
        repository.transaction(async (writer, sql) => {
          if (!sql || !current())
            throw Error('Overview order is no longer current.');
          for (const [key, expected] of capture) {
            const row = (
              await sql.execute(
                'SELECT value, updated_at FROM healthkit_sync_checkpoints WHERE checkpoint_key = ? LIMIT 1',
                [key],
              )
            ).rows[0];
            if (
              row?.value !== expected?.value ||
              row?.updated_at !== expected?.updatedAt
            )
              throw Error('Overview order changed before drop.');
          }
          if (!current()) throw Error('Overview order is no longer current.');
          const result = await operation(writer, sql);
          if (!current()) throw Error('Overview order is no longer current.');
          return result;
        }),
    },
    next,
  );
  return true;
}

export async function captureOverviewWidgetOwner() {
  const { openLocalStorage, isCurrentLocalRecordRepository } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const db = await openLocalStorage();
  const current = () => isCurrentLocalRecordRepository(db);
  if (!current()) return;
  const checkpoints = await captureOverviewWidgetOrder(db);
  return current() ? { db, current, checkpoints } : undefined;
}
