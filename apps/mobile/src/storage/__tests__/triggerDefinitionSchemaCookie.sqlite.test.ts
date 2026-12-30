import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { initializeMemoryOnlyTempStore } from '../memoryOnlyTempStore';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import {
  proveConversationPreviewMetadataSchema,
  setupConversationPreviewSchema,
} from '../conversationPreviewSchema';
import { setupResearchInputGuards } from '../researchInputGuards';
import { setupSummaryRetentionSchema } from '../summaryRetentionSchema';
import { replaceTriggerDefinition } from '../triggerDefinition';

async function installedDatabase() {
  const f = await openMigratedMemoryDatabase();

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

test('warm research and preview preparation dispatch no schema or TEMP policy writes', async () => {
  const f = await openMigratedMemoryDatabase();
  const statements: string[] = [];
  const owner = guardedNativeDatabase({
    ...f.database,
    execute(statement, bindings) {
      statements.push(statement);
      return f.database.execute(statement, bindings);
    },
    transaction(operation) {
      return f.database.transaction(tx =>
        operation({
          ...tx,
          execute(statement, bindings) {
            statements.push(statement);
            return tx.execute(statement, bindings);
          },
        }),
      );
    },
  });
  try {
    await initializeMemoryOnlyTempStore(owner);
    await owner.transaction(async tx => {
      await setupSummaryRetentionSchema(tx);
      await setupConversationArtifactSchema(tx);
    });
    await createResearchArtifactStorage(owner).currentGeneration();
    const facade = agentMemoryDatabaseFacade(owner);
    statements.length = 0;
    expect(await proveConversationPreviewMetadataSchema(owner)).toBe(true);
    await createResearchArtifactStorage(facade).currentGeneration();
    await owner.transaction(setupConversationPreviewSchema);
    expect(
      statements.filter(sql =>
        /^(CREATE|DROP|ALTER|PRAGMA temp_store\s*=)/iu.test(sql),
      ),
    ).toEqual([]);
    // Missing and stale guards are repaired, not certified merely by table names.
    await owner.execute('DROP TRIGGER research_session_removed', []);
    await owner.execute('DROP TRIGGER conversation_preview_answer_saved', []);
    await owner.execute(
      'CREATE TRIGGER conversation_preview_answer_saved AFTER INSERT ON conversation_artifacts BEGIN SELECT 1; END',
      [],
    );
    await owner.execute(
      'CREATE TRIGGER conversation_preview_research_artifacts_insert AFTER INSERT ON research_artifacts BEGIN SELECT 1; END',
      [],
    );
    expect(await proveConversationPreviewMetadataSchema(owner)).toBe(false);
    await createResearchArtifactStorage(facade).currentGeneration();
    await owner.transaction(setupConversationPreviewSchema);
    expect(await proveConversationPreviewMetadataSchema(owner)).toBe(true);
    const result = await owner.execute(
      "SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name IN ('research_session_removed','conversation_preview_answer_saved','conversation_preview_research_artifacts_insert') ORDER BY name",
      [],
    );
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.sql).toContain(
      'DELETE FROM conversation_request_previews',
    );
    expect(result.rows[1]?.sql).toContain('DELETE FROM research_artifacts');
    await owner.execute(
      'ALTER TABLE conversation_request_previews ADD COLUMN unexpected TEXT',
      [],
    );
    expect(await proveConversationPreviewMetadataSchema(owner)).toBe(false);
  } finally {
    f.close();
  }
});

test('failed research installation does not certify its rolled-back schema', async () => {
  const f = await openMigratedMemoryDatabase();
  let fail = true;
  const database = {
    ...f.database,
    transaction(operation: Parameters<typeof f.database.transaction>[0]) {
      return f.database.transaction(async tx => {
        await operation(tx);
        if (fail) throw new Error('synthetic failed setup');
      });
    },
  };
  try {
    const store = createResearchArtifactStorage(database);
    await expect(store.currentGeneration()).rejects.toThrow(
      'synthetic failed setup',
    );
    const tables = () =>
      f.database.execute(
        "SELECT name FROM sqlite_master WHERE name='research_artifacts'",
      );
    expect((await tables()).rows).toEqual([]);
    fail = false;
    expect(await store.currentGeneration()).toBe(0);
    expect((await tables()).rows).toHaveLength(1);
    expect(
      await createResearchArtifactStorage(database).currentGeneration(),
    ).toBe(0);
  } finally {
    f.close();
  }
});
