import { cleanupScopedRecordMutationWitness } from './scopedRecordMutationCleanup';
import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import type {
  ScopedEvidenceMutationWitness,
  ScopedEvidenceStatus,
} from '../healthEvidence/healthContext/scopedEvidenceMutation';
import { hasMemoryOnlyTempStore } from './memoryOnlyTempStore';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from './protectedReadLease';
import {
  executeScopedMutationControl,
  ownedScopedRecordEpoch,
  scopedMutationControlVersion,
  type ScopedMutationRule,
  meta,
  scopes,
  rulesTable,
  identifier,
  credit,
  sameCounter,
  auditTable,
  watchTable,
} from './scopedMutationControl';
import {
  sample,
  prepareScopedDerivedCounters,
  armScopedDerivedCounters,
  scopedDerivedCountersCurrent,
} from './scopedMutationAccounting';
import { potentialReplacementTargets } from './scopedMutationReplacementTargets';
import {
  setupCanonicalWriterEvents,
  watchCanonicalWriterEvents,
  noPendingCanonicalWriterEvents,
} from './scopedCanonicalWriterEvents';
import {
  registerScopedRollbackWitness,
  rememberScopedRollbackSample,
  matchesScopedRollback,
} from './scopedNativeRollbackAccounting';
export type { ScopedMutationRule } from './scopedMutationControl';
const serials = new WeakMap<object, number>();
/** Arm the actual native-owned witness before evidence awaits; store only
 * operation flags and local predicate metadata in the memory-only TEMP store. */
export async function createScopedRecordMutationWitness(
  database: SqlDatabase,
  tx: SqlExecutor,
  rules: readonly ScopedMutationRule[],
  isCurrent: () => boolean,
): Promise<
  (ScopedEvidenceMutationWitness & { dispose(): Promise<void> }) | undefined
> {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (
    !owner ||
    !isCurrent() ||
    ownedScopedRecordEpoch(tx, owner) === undefined ||
    !(await hasMemoryOnlyTempStore(tx))
  )
    return;
  const counters = await prepareScopedDerivedCounters(tx, rules);
  if (!counters) return;
  const id = (serials.get(owner) ?? 0) + 1;
  if (!Number.isSafeInteger(id)) return;
  serials.set(owner, id);
  const run = (sql: string, parameters?: SqlValue[]) =>
    executeScopedMutationControl(tx, owner, sql, parameters);
  const control = scopedMutationControlVersion(owner);
  await run(
    `CREATE TEMP TABLE IF NOT EXISTS ${meta} (accounted INTEGER NOT NULL)`,
  );
  await run(
    `CREATE TEMP TABLE IF NOT EXISTS ${scopes} (id INTEGER PRIMARY KEY,touched INTEGER NOT NULL,unknown INTEGER NOT NULL)`,
  );
  await run(
    `CREATE TEMP TABLE IF NOT EXISTS ${rulesTable} (scope INTEGER NOT NULL,table_name TEXT NOT NULL,args TEXT NOT NULL,PRIMARY KEY(scope,table_name)) WITHOUT ROWID`,
  );
  await run(
    `INSERT INTO temp.${meta} SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM temp.${meta})`,
  );
  await run(`INSERT INTO temp.${scopes} VALUES (?,0,0)`, [id]);
  await run(credit(1));
  const replacementTargets = await potentialReplacementTargets(tx);
  const writerEvents = rules.some(rule => rule.kind === 'canonical-writer');
  if (writerEvents) await setupCanonicalWriterEvents(run);
  for (const rule of rules) {
    identifier(rule.table);
    if (
      rule.kind === 'relevant' &&
      rule.parameters.some(
        value => typeof value === 'number' && !Number.isFinite(value),
      )
    )
      throw new Error('Invalid scope metadata.');
    await auditTable(run, rule.table);
    await run(`INSERT INTO temp.${rulesTable} VALUES (?,?,?)`, [
      id,
      rule.table,
      JSON.stringify(rule.kind === 'relevant' ? rule.parameters : []),
    ]);
    await run(credit(1));
    if (rule.kind === 'relevant')
      await watchTable(run, tx, id, rule, replacementTargets);
    else if (rule.kind === 'canonical-writer')
      await watchCanonicalWriterEvents(run, tx, id, rule.table);
  }
  const initialCounters = await armScopedDerivedCounters(run, tx, counters);
  const initial = await sample(tx, id);
  const initialEpoch = ownedScopedRecordEpoch(tx, owner);
  if (
    !initial ||
    !initialCounters ||
    !isCurrent() ||
    initialEpoch === undefined ||
    scopedMutationControlVersion(owner) !== control
  )
    throw new Error('Scoped mutation setup retired.');
  const { initialCredit, release: releaseRollback } =
    registerScopedRollbackWitness(owner);
  let disposed = false;
  const live = () =>
    !disposed &&
    isCurrent() &&
    protectedDatabaseOwnerIdentity(database) === owner;
  return {
    owner,
    async current({
      signal,
      fromEpoch,
      toEpoch,
      transaction,
    }): Promise<ScopedEvidenceStatus> {
      if (signal.aborted) return 'cancelled';
      if (
        !live() ||
        !sameCounter(fromEpoch) ||
        !sameCounter(toEpoch) ||
        fromEpoch < initialEpoch ||
        toEpoch < fromEpoch ||
        scopedMutationControlVersion(owner) !== control
      )
        return 'unavailable';
      let status: ScopedEvidenceStatus = 'unavailable';
      const read = async (borrowed: SqlExecutor) => {
        if (ownedScopedRecordEpoch(borrowed, owner) !== toEpoch) return;
        const now = await sample(borrowed, id);
        if (signal.aborted) {
          status = 'cancelled';
          return;
        }
        if (
          !now ||
          !live() ||
          ownedScopedRecordEpoch(borrowed, owner) !== toEpoch ||
          scopedMutationControlVersion(owner) !== control
        )
          return;
        if (now.touched === 1) {
          status = 'changed';
          return;
        }
        if (
          now.unknown === 1 ||
          now.schema !== initial.schema ||
          now.data !== initial.data ||
          now.local < initial.local ||
          now.accounted < initial.accounted ||
          !matchesScopedRollback(owner, initial, now, initialCredit) ||
          !(await scopedDerivedCountersCurrent(borrowed, initialCounters)) ||
          (writerEvents &&
            !(await noPendingCanonicalWriterEvents(borrowed, id)))
        )
          return;
        if (signal.aborted) {
          status = 'cancelled';
          return;
        }
        if (
          !live() ||
          ownedScopedRecordEpoch(borrowed, owner) !== toEpoch ||
          scopedMutationControlVersion(owner) !== control
        )
          return;
        if (transaction)
          rememberScopedRollbackSample(borrowed, owner, now, toEpoch);
        status = 'current';
      };
      try {
        if (transaction) await read(transaction);
        else {
          if (settledRecordMutation(database) !== toEpoch) return 'unavailable';
          await database.transaction(read);
          if (settledRecordMutation(database) !== toEpoch) return 'unavailable';
        }
      } catch {
        return signal.aborted ? 'cancelled' : 'unavailable';
      }
      return signal.aborted ? 'cancelled' : live() ? status : 'unavailable';
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      releaseRollback();
      await cleanupScopedRecordMutationWitness(
        database,
        owner,
        id,
        rules,
        writerEvents,
      );
    },
  };
}
