import type { SqlExecutor } from '@orot/storage';
import {
  journalEpochTableSql,
  journalSourceTables,
  journalSourceEvents,
  journalSourceGuard,
  journalSourceInvalidationSql,
  steeringEpochChangedSql,
} from './conversationWorkflowCatalogSql';
import { actionRecoveryEpochChangedSql } from './conversationActionRecoverySchema';
import { coldResumeEpochChangedSql } from './conversationColdResumeSchema';
import {
  proveDerivedCounterCatalog,
  type DerivedCounter,
  type DerivedCounterEvent,
} from './scopedDerivedMutationCounter';
export const journalCounterTable = 'conversation_journal_epoch';
export const journalCounterAudit = 'orot_scope_journal_epoch';
/** This attests only the scalar canonical invalidation event. It never grants
 * workflow recovery, and actual journal/recovery row mutations still require
 * their own positively scoped rules (otherwise the witness fails closed). */
export async function proveScopedJournal(
  tx: SqlExecutor,
): Promise<DerivedCounter | undefined> {
  const schema = await tx.execute(
    "SELECT name,sql FROM main.sqlite_master WHERE type='table'",
  );
  const stored = schema.rows.filter(row => row.name === journalCounterTable);
  if (
    stored.length !== 1 ||
    stored[0]?.sql !== journalEpochTableSql.replace(' IF NOT EXISTS ', ' ')
  )
    return;
  const { rows } = await tx.execute(
    "SELECT value FROM conversation_journal_epoch WHERE id=1 AND typeof(value)='integer' AND value>=0",
  );
  if (
    rows.length !== 1 ||
    typeof rows[0]?.value !== 'number' ||
    !Number.isSafeInteger(rows[0].value)
  )
    return;
  const names = new Set(schema.rows.map(row => row.name));
  const events: DerivedCounterEvent[] = [];
  for (const table of journalSourceTables) {
    if (!names.has(table)) continue;
    for (const event of journalSourceEvents(table)) {
      if (event !== 'INSERT' && event !== 'UPDATE' && event !== 'DELETE')
        return;
      const clause = journalSourceGuard(table, event);
      if (clause && (!clause.startsWith('WHEN ') || !clause.endsWith(' ')))
        return;
      const guard = clause ? clause.slice(5).trimEnd() : '1';
      events.push({
        table,
        event,
        guard,
        increments: [1],
        sql: journalSourceInvalidationSql(
          table,
          event,
          `journal_source_${table}_${event}`,
        ),
      });
    }
  }
  const spec: DerivedCounter = {
    table: journalCounterTable,
    audit: journalCounterAudit,
    identity: 'id',
    fields: [{ name: 'value', allowed: [1] }],
    events,
    optionalTriggers: [
      steeringEpochChangedSql,
      coldResumeEpochChangedSql,
      actionRecoveryEpochChangedSql,
    ],
  };
  return (await proveDerivedCounterCatalog(tx, spec)) ? spec : undefined;
}
