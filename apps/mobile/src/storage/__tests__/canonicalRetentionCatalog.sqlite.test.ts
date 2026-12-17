import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  preservesRetentionCatalog,
  readRetentionCatalog,
} from '../canonicalRetentionCatalog';
import { setupConversationOperationJournal } from '../conversationOperationJournalSchema';
import {
  readingPositionCatalogDefinitions,
  setupConversationReadingPositionSchema,
} from '../conversationReadingPositionSchema';
import { workflowResumeTableSql } from '../conversationWorkflowCatalogSql';

test.each([
  'known workflow',
  'same-name impostor',
  'same-name no-op trigger',
  'replaced guard',
  'migration',
])('SQLite catalog re-attestation: %s', async variant => {
  const connection = openSqliteTestDatabase(':memory:', 'deferred');
  const { database } = connection;
  try {
    await database.execute('CREATE TABLE original_guard_subject (id INTEGER)');
    await database.execute(
      'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY)',
    );
    await database.execute(
      'CREATE TRIGGER original_guard AFTER INSERT ON original_guard_subject BEGIN SELECT 1; END',
    );
    const before = await readRetentionCatalog(database);
    if (!before) throw Error('Missing original synthetic catalog');
    await database.execute(
      variant === 'same-name impostor'
        ? 'CREATE TABLE conversation_workflow_resumes (different INTEGER)'
        : workflowResumeTableSql,
    );
    if (variant === 'same-name no-op trigger')
      await database.execute(
        'CREATE TRIGGER conversation_resume_request_removed AFTER DELETE ON conversation_requests BEGIN SELECT 1; END',
      );
    if (variant === 'replaced guard') {
      await database.execute('DROP TRIGGER original_guard');
      await database.execute(
        'CREATE TRIGGER original_guard AFTER INSERT ON original_guard_subject BEGIN SELECT 2; END',
      );
    }
    if (variant === 'migration')
      await database.execute('PRAGMA user_version=1');
    const after = await readRetentionCatalog(database);
    if (!after) throw Error('Missing next synthetic catalog');
    expect(
      preservesRetentionCatalog(
        before,
        after,
        after.schemaVersion - before.schemaVersion,
      ),
    ).toBe(variant === 'known workflow');
  } finally {
    connection.close();
  }
});

test('stock journal migrates existing purpose-less rows without changing their bytes', async () => {
  const connection = openSqliteTestDatabase(':memory:', 'deferred');
  const { database } = connection;
  try {
    await database.execute(
      'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY)',
    );
    await database.execute(workflowResumeTableSql);
    await database.execute(
      'CREATE TABLE conversation_operation_journal (request_id TEXT NOT NULL, run_id TEXT NOT NULL, operation_id TEXT NOT NULL, input TEXT, refs TEXT, status TEXT NOT NULL, revision INTEGER NOT NULL, claim TEXT, result TEXT, PRIMARY KEY(request_id, run_id, operation_id))',
    );
    await database.execute(
      "INSERT INTO conversation_operation_journal VALUES ('r1', 'run1', 'operation1', '{}', '[]', 'completed', 1, NULL, '{}')",
    );
    const previous = (
      await database.execute('SELECT * FROM conversation_operation_journal')
    ).rows[0];
    await setupConversationOperationJournal(database);
    expect(
      (await database.execute('SELECT * FROM conversation_operation_journal'))
        .rows,
    ).toEqual([{ ...previous, purpose: null }]);
  } finally {
    connection.close();
  }
});

test.each([
  'exact',
  'prior exact subset',
  'missing position table',
  'missing position trigger',
  'malformed position table',
  'impostor',
  'unrelated',
  'retired-guard',
] as const)(
  'SQLite catalog certifies only established reading-position definitions: %s',
  async variant => {
    const connection = openSqliteTestDatabase(':memory:', 'deferred');
    const { database } = connection;
    try {
      for (const table of [
        'conversation_artifact_generation',
        'conversation_artifact_sessions',
        'conversation_artifacts',
        'conversation_tool_events',
        'conversation_requests',
      ]) {
        await database.execute(`CREATE TABLE ${table} (id TEXT PRIMARY KEY)`);
      }
      await database.execute(
        'CREATE TRIGGER prior_fence AFTER INSERT ON conversation_artifacts BEGIN SELECT 1; END',
      );
      const table = readingPositionCatalogDefinitions.get(
        'conversation_reading_positions',
      );
      const guard = readingPositionCatalogDefinitions.get(
        'conversation_reading_clear',
      );
      if (!table || !guard)
        throw new Error('Missing shared schema definitions');
      if (
        variant === 'prior exact subset' ||
        variant === 'missing position trigger'
      )
        await database.execute(table.sql);
      if (variant === 'malformed position table')
        await database.execute(
          'CREATE TABLE conversation_reading_positions (malformed INTEGER)',
        );
      const before = await readRetentionCatalog(database);
      if (variant === 'impostor')
        await database.execute(
          'CREATE TRIGGER conversation_reading_conversation_requests_removed AFTER DELETE ON conversation_requests BEGIN SELECT 1; END',
        );
      if (
        variant === 'missing position table' ||
        variant === 'missing position trigger'
      )
        await database.execute(guard.sql);
      else await setupConversationReadingPositionSchema(database);
      if (variant === 'unrelated')
        await database.execute('CREATE TABLE other_new_table (id TEXT)');
      if (variant === 'retired-guard')
        await database.execute('DROP TRIGGER prior_fence');
      const after = await readRetentionCatalog(database);
      if (!before || !after) throw new Error('Missing synthetic catalog');
      const delta = after.schemaVersion - before.schemaVersion;
      if (variant === 'exact') expect(delta).toBe(7);
      expect(preservesRetentionCatalog(before, after, delta)).toBe(
        variant === 'exact' || variant === 'prior exact subset',
      );
    } finally {
      connection.close();
    }
  },
);
