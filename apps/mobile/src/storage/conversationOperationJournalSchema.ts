import {
  journalSourceTables,
  journalSourceEvents,
  operationJournalTableSql,
  journalEpochTableSql,
  journalRequestRemovedSql,
  journalSourceInvalidationSql,
} from './conversationWorkflowCatalogSql';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readRetentionSchemaCookie } from './canonicalRetentionSchema';
import { memoryErasureGuard } from './memoryContentChange';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { replaceTriggerDefinition } from './triggerDefinition';

const installed = new WeakMap<object, number>();

/** Install in the caller's transaction, after every source table it watches. */
export async function installConversationOperationJournal(sql: SqlExecutor) {
  // Re-read the current main catalog rather than trusting a cached setup
  // whose cookie moved. Existing idempotent DDL still incurs a guarded
  // mutation dispatch on the shared application connection.
  const schema = (
    await sql.execute(
      "SELECT type, name FROM main.sqlite_master WHERE type IN ('table', 'trigger')",
    )
  ).rows;
  const tablesInMain = new Set(
    schema.filter(row => row.type === 'table').map(row => row.name),
  );
  const triggersInMain = new Set(
    schema.filter(row => row.type === 'trigger').map(row => row.name),
  );
  if (!tablesInMain.has('conversation_operation_journal'))
    await sql.execute(operationJournalTableSql);
  // Existing private journals remain task intents by default. Never infer purpose from prose.
  const columns = (
    await sql.execute('PRAGMA table_info(conversation_operation_journal)')
  ).rows;
  if (!columns.some(column => column.name === 'purpose'))
    await sql.execute(
      'ALTER TABLE conversation_operation_journal ADD COLUMN purpose TEXT',
    );
  if (!tablesInMain.has('conversation_journal_epoch'))
    await sql.execute(journalEpochTableSql);
  // Do not skip repair of a missing singleton, and never overwrite its epoch.
  if (
    !(
      await sql.execute(
        'SELECT id FROM conversation_journal_epoch WHERE id = 1',
      )
    ).rows.length
  )
    await sql.execute(
      'INSERT OR IGNORE INTO conversation_journal_epoch VALUES (1, 0)',
    );
  for (const [table, key] of [
    ['conversation_workflow_resumes', 'request_id'],
    ['conversation_requests', 'id'],
  ]) {
    if (triggersInMain.has(`journal_${table}_removed`)) continue;
    await sql.execute(journalRequestRemovedSql(table, key));
  }
  const sourceSchema = (
    await sql.execute(
      "SELECT type, name FROM main.sqlite_master WHERE type IN ('table', 'trigger')",
    )
  ).rows;
  const existingSources = new Set(
    sourceSchema.filter(row => row.type === 'table').map(row => row.name),
  );
  const existingSourceTriggers = new Set(
    sourceSchema.filter(row => row.type === 'trigger').map(row => row.name),
  );
  // Conservative invalidation avoids resolving potentially deleted private sources.
  // Unrelated edits may block resume, but never turn uncertain work into a new call.
  for (const table of journalSourceTables) {
    if (!existingSources.has(table)) continue;
    for (const event of journalSourceEvents(table)) {
      const trigger = `journal_source_${table}_${event}`;
      const definition = journalSourceInvalidationSql(table, event, trigger);
      if (!existingSourceTriggers.has(trigger)) await sql.execute(definition);
      // An earlier build installed this trigger without its guard.
      else if (memoryErasureGuard(table, event))
        await replaceTriggerDefinition(sql, definition);
    }
  }
}

/** Private operation payloads remain in the encrypted DB and are never graph channel values. */
export async function setupConversationOperationJournal(database: SqlDatabase) {
  const owner = protectedDatabaseOwnerIdentity(database) ?? database;
  const certified = installed.get(owner);
  // Every journal operation calls this. Any schema change, including a source
  // table opened lazily, moves the main schema cookie, so an unchanged cookie
  // on the same connection means the catalog probe below would find nothing
  // to add. Deleting the singleton row does not move the cookie: check it.
  if (certified !== undefined) {
    const current = await readRetentionSchemaCookie(database).catch(
      () => undefined,
    );
    const singleton = await database
      .execute('SELECT id FROM conversation_journal_epoch WHERE id = 1')
      .then(result => result.rows.length > 0)
      .catch(() => false);
    if (current === certified && singleton) return;
    installed.delete(owner);
  }
  let cookie: number | undefined;
  await database.transaction(async sql => {
    await installConversationOperationJournal(sql);
    // Certify only the cookie this installer committed, never a later one.
    cookie = await readRetentionSchemaCookie(sql);
  });
  if (cookie !== undefined) installed.set(owner, cookie);
}
