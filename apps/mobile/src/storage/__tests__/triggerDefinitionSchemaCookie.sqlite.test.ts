import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { setupConversationPreviewSchema } from '../conversationPreviewSchema';
import { setupResearchInputGuards } from '../researchInputGuards';
import { setupSummaryRetentionSchema } from '../summaryRetentionSchema';
import { replaceTriggerDefinition } from '../triggerDefinition';

async function installedDatabase() {
  const f = openSqliteTestDatabase(':memory:');
  await runMigrations(f.database);
  await f.database.transaction(async tx => {
    await setupSummaryRetentionSchema(tx);
    await setupConversationArtifactSchema(tx);
  });
  const cookie = async () =>
    (await f.database.execute('PRAGMA schema_version')).rows[0]?.schema_version;
  const triggers = async () =>
    (
      await f.database.execute(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
      )
    ).rows;
  return { f, cookie, triggers };
}

test('rerunning installed retention, preview and research setup keeps the schema cookie', async () => {
  const { f, cookie, triggers } = await installedDatabase();
  try {
    const before = await cookie();
    const definitions = await triggers();
    // These run again on a relaunch and before each conversation preview.
    await f.database.transaction(async tx => {
      await setupSummaryRetentionSchema(tx);
      await setupConversationArtifactSchema(tx);
    });
    await f.database.transaction(setupConversationPreviewSchema);
    await f.database.transaction(setupResearchInputGuards);
    expect(await cookie()).toBe(before);
    // The installed guards are the same exact definitions, not merely names.
    expect(await triggers()).toEqual(definitions);
  } finally {
    f.close();
  }
});

test('a changed or missing trigger definition is still replaced', async () => {
  const { f, cookie } = await installedDatabase();
  try {
    const name = 'conversation_completion_answer_removed';
    const read = async () =>
      (
        await f.database.execute(
          "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
          [name],
        )
      ).rows[0]?.sql;
    const installed = await read();
    expect(typeof installed).toBe('string');
    // Simulate an older stored guard from a previous app version.
    await f.database.execute(`DROP TRIGGER ${name}`);
    await f.database.execute(
      `CREATE TRIGGER ${name} AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_completions WHERE message_id = OLD.id; END`,
    );
    const stale = await cookie();
    await f.database.transaction(setupConversationArtifactSchema);
    expect(await read()).toBe(installed);
    expect(await cookie()).not.toBe(stale);
    await f.database.execute(`DROP TRIGGER ${name}`);
    await f.database.transaction(tx =>
      replaceTriggerDefinition(tx, String(installed)),
    );
    expect(await read()).toBe(installed);
  } finally {
    f.close();
  }
});

test('an invalid trigger definition is rejected before any schema change', async () => {
  const { f, cookie } = await installedDatabase();
  try {
    const before = await cookie();
    await expect(
      f.database.transaction(tx =>
        replaceTriggerDefinition(tx, 'DROP TABLE conversation_artifacts'),
      ),
    ).rejects.toThrow('Invalid app trigger definition.');
    expect(await cookie()).toBe(before);
  } finally {
    f.close();
  }
});
