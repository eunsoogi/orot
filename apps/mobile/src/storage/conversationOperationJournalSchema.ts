import {
  operationJournalTableSql,
  journalRequestFinishedSql,
  journalRequestRemovedSql,
} from './conversationWorkflowCatalogSql';
import type { SqlExecutor } from '@orot/storage';
import { cachedSchemaInstaller } from './schemaCookieReuse';

const journal = 'conversation_operation_journal';

/** Install in the caller's transaction. Only what the catalog lacks is
 * created: idempotent DDL still incurs a guarded mutation dispatch on the
 * shared application connection. */
export async function installConversationOperationJournal(sql: SqlExecutor) {
  const { rows } = await sql.execute(
    `SELECT type, name FROM main.sqlite_master
     WHERE name = '${journal}' OR name GLOB 'journal_*'
     OR name = 'conversation_journal_epoch'`,
  );
  const present = new Set(rows.map(row => row.name));
  if (!present.has(journal)) await sql.execute(operationJournalTableSql);
  // Existing private journals remain task intents by default. Never infer purpose from prose.
  const columns = (await sql.execute(`PRAGMA table_info(${journal})`)).rows;
  if (!columns.some(column => column.name === 'purpose'))
    await sql.execute(`ALTER TABLE ${journal} ADD COLUMN purpose TEXT`);
  for (const [table, key] of [
    ['conversation_workflow_resumes', 'request_id'],
    ['conversation_requests', 'id'],
  ])
    if (!present.has(`journal_${table}_removed`))
      await sql.execute(journalRequestRemovedSql(table, key));
  if (!present.has('journal_request_finished'))
    await sql.execute(journalRequestFinishedSql);
  // Earlier builds discarded the work of every running answer when any record
  // changed. Remove their triggers and the counter that the triggers advanced.
  for (const { type, name } of rows)
    if (
      name === 'conversation_journal_epoch' ||
      String(name).startsWith('journal_source_')
    )
      await sql.execute(
        type === 'table' ? `DROP TABLE ${name}` : `DROP TRIGGER ${name}`,
      );
}

/** Private operation payloads remain in the encrypted DB and are never graph channel values. */
export const setupConversationOperationJournal = cachedSchemaInstaller(
  installConversationOperationJournal,
);
