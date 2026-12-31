import type { SqlExecutor } from '@orot/storage';
import { stepEndIndexSql } from '../healthEvidence/healthContext/stepEndIndexSql';
import { readCompleteCatalog } from './triggerDefinition';
import {
  conversationReadingPositionTable,
  readingPositionCatalogDefinitions,
} from './conversationReadingPositionSchema';
import {
  fixedWorkflowDefinitions,
  journalSourceInvalidationSql,
  journalSourceTables,
  journalSourceEvents,
} from './conversationWorkflowCatalogSql';

type Definition = {
  type: string;
  name: string;
  table: string;
  rootPage: number;
  sql: string | null;
};

export type RetentionCatalog = {
  readonly schemaVersion: number;
  readonly userVersion: number;
  readonly definitions: ReadonlyMap<string, Definition>;
};

/** Keep existing exact catalog definitions, not private records, as an owner-local proof. */
export async function readRetentionCatalog(
  executor: SqlExecutor,
): Promise<RetentionCatalog | undefined> {
  const cached = await readCompleteCatalog(executor);
  if (cached) return cached;
  const { rows } = await executor.execute(
    'SELECT type, name, tbl_name, rootpage, sql, schema_version, user_version FROM main.sqlite_master CROSS JOIN pragma_schema_version CROSS JOIN pragma_user_version',
  );
  const schemaVersion = rows[0]?.schema_version;
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion))
    return undefined;
  const userVersion = rows[0]?.user_version;
  if (typeof userVersion !== 'number' || !Number.isSafeInteger(userVersion))
    return undefined;
  const catalog = new Map<string, Definition>();
  for (const row of rows) {
    if (
      row.user_version !== userVersion ||
      row.schema_version !== schemaVersion ||
      typeof row.type !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.tbl_name !== 'string' ||
      typeof row.rootpage !== 'number' ||
      (row.sql !== null && typeof row.sql !== 'string')
    )
      return undefined;
    catalog.set(row.name, {
      type: row.type,
      name: row.name,
      table: row.tbl_name,
      rootPage: row.rootpage,
      sql: row.sql,
    });
  }
  return catalog.size === rows.length
    ? { userVersion, schemaVersion, definitions: catalog }
    : undefined;
}

const workflowTable = new Set([
  'conversation_workflow_resumes',
  'conversation_operation_journal',
  'conversation_journal_epoch',
  'conversation_steering',
  'conversation_steering_bindings',
  'conversation_live_steering',
  'conversation_steering_receipt_times',
]);

const workflowTriggers = new Map([
  ['conversation_resume_request_removed', 'conversation_requests'],
  ['conversation_resume_request_stopped', 'conversation_requests'],
  ['conversation_resume_request_cancelled', 'conversation_requests'],
  [
    'journal_conversation_workflow_resumes_removed',
    'conversation_workflow_resumes',
  ],
  ['journal_conversation_requests_removed', 'conversation_requests'],
  ['steering_receipt_times_removed', 'conversation_steering'],
  ['live_steering_removed', 'conversation_steering'],
  ['steering_conversation_requests_removed', 'conversation_requests'],
  [
    'steering_conversation_workflow_resumes_removed',
    'conversation_workflow_resumes',
  ],
  ['steering_epoch_changed', 'conversation_journal_epoch'],
  ['steering_request_completed', 'conversation_requests'],
]);

// SQLite omits the optional creation clause from stored schema text.
const storedDefinition = (sql: string) =>
  sql.replace(/^(CREATE (?:TABLE|TRIGGER)) IF NOT EXISTS /, '$1 ');
const workflowDefinitions = new Set(
  fixedWorkflowDefinitions.map(storedDefinition),
);

const positionIndexName = `sqlite_autoindex_${conversationReadingPositionTable}_1`;

function isPositionFamilyAddition(added: Definition) {
  return (
    readingPositionCatalogDefinitions.has(added.name) ||
    (added.type === 'index' && added.table === conversationReadingPositionTable)
  );
}

/** A trigger may be created even when the table its body references is absent.
 * The real installer is atomic: attest the full final family, not just the additions. */
function hasCompletePositionSchema(current: RetentionCatalog['definitions']) {
  const index = current.get(positionIndexName);
  const table = current.get(conversationReadingPositionTable);
  if (
    !index ||
    !table ||
    index.type !== 'index' ||
    index.table !== conversationReadingPositionTable ||
    index.sql !== null ||
    index.rootPage <= 0 ||
    table.rootPage <= 0 ||
    index.rootPage === table.rootPage
  )
    return false;
  for (const [name, expected] of readingPositionCatalogDefinitions) {
    const entry = current.get(name);
    if (
      !entry ||
      entry.type !== expected.type ||
      entry.table !== expected.table ||
      entry.sql !== expected.sql ||
      (entry.type === 'trigger' &&
        (entry.rootPage !== 0 || current.get(entry.table)?.type !== 'table'))
    )
      return false;
  }
  return true;
}

function isKnownAddition(
  added: Definition,
  current: RetentionCatalog['definitions'],
  previous: RetentionCatalog['definitions'],
  completePositionSchema: () => boolean,
) {
  if (isPositionFamilyAddition(added)) {
    if (!completePositionSchema()) return false;
    // The full family verifies the exact known members and its one implicit index.
    if (added.type === 'index')
      return added.name === positionIndexName && !previous.has(added.table);
    return (
      added.type === 'table' || previous.get(added.table)?.type === 'table'
    );
  }
  if (added.sql === stepEndIndexSql) return true;
  const exact = added.sql !== null && workflowDefinitions.has(added.sql);
  if (added.type === 'table')
    return exact && added.name === added.table && workflowTable.has(added.name);
  if (added.type === 'index')
    return (
      added.sql === null &&
      workflowTable.has(added.table) &&
      !previous.has(added.table) &&
      current.get(added.table)?.type === 'table' &&
      added.name.startsWith(`sqlite_autoindex_${added.table}_`)
    );
  if (added.type !== 'trigger') return false;
  return (
    (exact && workflowTriggers.get(added.name) === added.table) ||
    (previous.get(added.table)?.type === 'table' &&
      journalSourceTables.has(added.table) &&
      journalSourceEvents(added.table).some(
        event =>
          added.sql ===
            storedDefinition(
              journalSourceInvalidationSql(added.table, event, added.name),
            ) && added.name === `journal_source_${added.table}_${event}`,
      ))
  );
}

/** Only exact, additive lazy infrastructure may preserve this certificate.
 * Real upgrades, overwritten triggers, drops and unrelated DDL use the full installer. */
export function preservesRetentionCatalog(
  previous: RetentionCatalog,
  next: RetentionCatalog,
  cookieDelta: number,
) {
  if (previous.userVersion !== next.userVersion) return false;
  let additions = 0;
  for (const [name, before] of previous.definitions) {
    const after = next.definitions.get(name);
    if (
      !after ||
      before.type !== after.type ||
      before.table !== after.table ||
      before.rootPage !== after.rootPage ||
      before.sql !== after.sql
    )
      return false;
  }
  let completePosition: boolean | undefined;
  const completePositionSchema = () =>
    (completePosition ??= hasCompletePositionSchema(next.definitions));
  for (const [name, added] of next.definitions) {
    if (previous.definitions.has(name)) continue;
    if (
      !isKnownAddition(
        added,
        next.definitions,
        previous.definitions,
        completePositionSchema,
      )
    )
      return false;
    // SQLite creates implicit primary-key indexes together with their tables.
    if (added.sql !== null) additions += 1;
  }
  return additions > 0 && additions === cookieDelta;
}
