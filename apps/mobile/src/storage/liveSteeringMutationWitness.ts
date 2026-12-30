import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadLease';
import { ownedScopedRecordEpoch } from './scopedMutationControl';
import {
  createScopedRecordMutationWitness,
  type ScopedMutationRule,
} from './scopedRecordMutationWitness';

const steeringTables = [
  'conversation_steering',
  'conversation_steering_bindings',
  'conversation_live_steering',
  'conversation_steering_receipt_times',
] as const;
const requiredCounters = [
  { table: 'health_context_generation', kind: 'health-generation' },
  { table: 'recent_catalog_revision_v1', kind: 'recent-catalog' },
  { table: 'conversation_journal_epoch', kind: 'journal-epoch' },
] as const;

/** A control receipt is independent of report source coverage. The original
 * request/run begins without steering state. A genuine request/run event,
 * including a transient accepted offer later erased by the global epoch,
 * prevents any bare live-only continuation. Other tables are unrelated to
 * this control selector only; all native row events remain accounted, and
 * the report's separate actual source receipt must also succeed. */
async function arm(
  database: SqlDatabase,
  tx: SqlExecutor,
  requestId: string,
  runId: string,
  signal: AbortSignal,
) {
  const isCurrent = () => !signal.aborted;
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner || !isCurrent() || !requestId || !runId) return;
  const epoch = ownedScopedRecordEpoch(tx, owner);
  if (epoch === undefined) return;
  const catalog = await tx.execute(
    "SELECT name FROM main.sqlite_master WHERE type='table' AND sql LIKE 'CREATE TABLE%' AND name NOT LIKE 'sqlite_%'",
  );
  const names = catalog.rows.map(row => row.name);
  if (
    names.some(name => typeof name !== 'string') ||
    [...steeringTables, ...requiredCounters.map(rule => rule.table)].some(
      name => !names.includes(name),
    )
  )
    return;
  const tapCounter = {
    table: 'agent_memory_recent_tap_sequence_v1',
    kind: 'agent-memory-recent-tap',
  } as const;
  const counters = [
    ...requiredCounters,
    ...(names.includes(tapCounter.table) ? [tapCounter] : []),
  ];
  const relevant: ScopedMutationRule[] = [];
  for (const table of steeringTables) {
    // No row may already be present under this exact run's request identity.
    const existing = await tx.execute(
      `SELECT 1 FROM ${table} WHERE request_id=? AND run_id=? LIMIT 1`,
      [requestId, runId],
    );
    if (existing.rows.length) return;
    relevant.push({
      table,
      kind: 'relevant',
      parameters: [requestId, runId],
      matches: (row, bind) =>
        `${row}.request_id=${bind(0)} AND ${row}.run_id=${bind(1)}`,
    });
  }
  const controls = new Set<string>([
    ...steeringTables,
    ...counters.map(rule => rule.table),
  ]);
  const independent: ScopedMutationRule[] = names.flatMap(name =>
    typeof name === 'string' && !controls.has(name)
      ? [{ table: name, kind: 'irrelevant' as const }]
      : [],
  );
  if (!isCurrent() || ownedScopedRecordEpoch(tx, owner) !== epoch) return;
  const witness = await createScopedRecordMutationWitness(
    database,
    tx,
    [...relevant, ...independent, ...counters],
    isCurrent,
  );
  if (!witness) return;
  return {
    async current(borrowed: SqlExecutor) {
      const toEpoch = ownedScopedRecordEpoch(borrowed, owner);
      return (
        toEpoch !== undefined &&
        isCurrent() &&
        (await witness.current({
          transaction: borrowed,
          signal,
          fromEpoch: epoch,
          toEpoch,
        })) === 'current'
      );
    },
    async dispose() {
      await witness.dispose();
    },
  };
}

/** Arm before any genuine steering offer or live-only operation can begin. */
export async function createLiveSteeringMutationWitness(
  database: SqlDatabase,
  requestId: string,
  runId: string,
  signal: AbortSignal,
): Promise<
  import('./liveScopedJournalAuthority').LiveSteeringMutationWitness | undefined
> {
  if (signal.aborted) return;
  const issued: { receipt?: Awaited<ReturnType<typeof arm>> } = {};
  try {
    await database.transaction(async tx => {
      issued.receipt = await arm(database, tx, requestId, runId, signal);
    });
  } catch {
    await issued.receipt?.dispose().catch(() => {});
    return;
  }
  const scoped = issued.receipt;
  if (!scoped) return;
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', abort);
    await scoped.dispose();
  };
  const abort = async () => {
    await dispose().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) {
    await dispose();
    return;
  }
  return {
    current: tx => (disposed ? Promise.resolve(false) : scoped.current(tx)),
    dispose,
  };
}
