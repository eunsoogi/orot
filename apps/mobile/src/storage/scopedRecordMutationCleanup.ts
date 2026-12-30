import type { SqlDatabase, SqlValue } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadLease';
import { hasMemoryOnlyTempStore } from './memoryOnlyTempStore';
import {
  ownedScopedRecordEpoch,
  executeScopedMutationControl,
  credit,
  sameCounter,
  rulesTable,
  scopes,
  meta,
  type ScopedMutationRule,
} from './scopedMutationControl';
import { scopedDerivedTables } from './scopedMutationAccounting';
import { discardCanonicalWriterEvents } from './scopedCanonicalWriterEvents';
import { writerEventsTable } from './scopedCanonicalWriterRows';
/** Dispose exactly this native owner's TEMP receipt, leaving concurrent scopes intact. */
export async function cleanupScopedRecordMutationWitness(
  database: SqlDatabase,
  owner: object,
  id: number,
  rules: readonly ScopedMutationRule[],
  writerEvents: boolean,
) {
  if (protectedDatabaseOwnerIdentity(database) !== owner) return;
  await database.transaction(async cleanup => {
    if (
      ownedScopedRecordEpoch(cleanup, owner) === undefined ||
      !(await hasMemoryOnlyTempStore(cleanup))
    )
      return;
    const exec = (sql: string, args?: SqlValue[]) =>
      executeScopedMutationControl(cleanup, owner, sql, args);
    for (const rule of rules)
      if (rule.kind === 'relevant' || rule.kind === 'canonical-writer') {
        for (const [timing, event] of [
          ['AFTER', 'INSERT'],
          ['AFTER', 'UPDATE'],
          ['AFTER', 'DELETE'],
        ]) {
          await exec(
            `DROP TRIGGER IF EXISTS temp.orot_scope_watch_${id}_${rule.table}_${timing}_${event}`,
          );
        }
      }
    if (writerEvents) await discardCanonicalWriterEvents(exec, id);
    const removed = await exec(`DELETE FROM temp.${rulesTable} WHERE scope=?`, [
      id,
    ]);
    if (!sameCounter(removed.rowsAffected))
      throw new Error('Scope rule cleanup unavailable.');
    await exec(credit(removed.rowsAffected));
    const flag = await exec(`DELETE FROM temp.${scopes} WHERE id=?`, [id]);
    if (!sameCounter(flag.rowsAffected))
      throw new Error('Scope cleanup unavailable.');
    await exec(credit(flag.rowsAffected));
    const { rows } = await cleanup.execute(
      `SELECT 1 FROM temp.${scopes} LIMIT 1`,
    );
    if (rows.length) return;
    const triggers = await cleanup.execute(
      "SELECT name FROM sqlite_temp_master WHERE type='trigger' AND name GLOB 'orot_scope_audit_*'",
    );
    for (const row of triggers.rows) {
      if (
        typeof row.name !== 'string' ||
        !/^orot_scope_audit_[a-zA-Z_0-9]+$/.test(row.name)
      )
        throw new Error('Scope audit cleanup unavailable.');
      await exec(`DROP TRIGGER IF EXISTS temp.${row.name}`);
    }
    for (const table of [
      ...scopedDerivedTables,
      writerEventsTable,
      rulesTable,
      scopes,
      meta,
    ])
      await exec(`DROP TABLE IF EXISTS temp.${table}`);
  });
}
