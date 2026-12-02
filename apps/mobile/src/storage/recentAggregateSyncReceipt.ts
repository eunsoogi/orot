import type { SqlExecutor } from '@orot/storage';

const sql =
  'SELECT total_changes() AS local, schema_version, data_version FROM pragma_schema_version CROSS JOIN pragma_data_version';

async function readStamp(tx: SqlExecutor) {
  // An optional paint receipt cannot turn a successful Settings write into a failure.
  const result = await tx.execute(sql).catch(() => undefined);
  if (!result) return;
  const { rows } = result;
  const value = rows[0];
  if (rows.length !== 1 || !value) return;
  const stamp = [value.local, value.schema_version, value.data_version];
  if (
    !stamp.every(
      part =>
        typeof part === 'number' && Number.isSafeInteger(part) && part >= 0,
    )
  )
    return;
  return stamp as [number, number, number];
}

/** Candidate for the settled Recent display only. The canonical caller must
 * sample inside the already-exclusive scoped aggregate-status transaction,
 * then seal with its exact native terminal receipt before releasing that slot.
 * This is never an authorization for rows, actions, or any other SQL. */
export async function observeRecentAggregateSyncCommit(
  tx: SqlExecutor,
  status: 'complete' | 'retryable',
) {
  const previous = await tx
    .execute(
      "SELECT value FROM main.healthkit_sync_checkpoints WHERE checkpoint_key = 'healthkit:auto-sync:last-status'",
    )
    .catch(() => undefined);
  // Initial writes and status transitions are not timestamp-only.
  if (previous?.rows.length !== 1 || previous.rows[0]?.value !== status) return;
  const before = await readStamp(tx);
  if (!before) return;
  let claimed = false;
  return async (
    native: SqlExecutor,
    settlement: 'committed' | 'rolled_back' | 'unconfirmed',
    current: () => boolean,
  ) => {
    if (claimed) return false;
    claimed = true;
    if (settlement !== 'committed' || !current()) return false;
    const after = await readStamp(native);
    if (!after || !current()) return false;
    return (
      after[0] === before[0] + 1 &&
      after[1] === before[1] &&
      after[2] === before[2]
    );
  };
}
