import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { ConversationArtifact } from '../conversationArtifactTypes';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { setupSummaryRetentionSchema } from '../summaryRetentionSchema';

const index = 'conversation_artifact_source_identity';
const schema = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT name, tbl_name, sql FROM main.sqlite_master WHERE type='index' AND name=?",
      [index],
    )
  ).rows;
const installed = [
  {
    name: index,
    tbl_name: 'conversation_artifact_sources',
    sql: 'CREATE INDEX conversation_artifact_source_identity ON conversation_artifact_sources (record_kind, record_id)',
  },
];
const cookie = async (database: SqlDatabase) =>
  (await database.execute('PRAGMA schema_version')).rows;
const rows = async (database: SqlDatabase) =>
  (
    await database.execute(
      'SELECT * FROM conversation_artifact_sources ORDER BY artifact_id,record_kind,record_id',
    )
  ).rows;
const canonical = (database: SqlDatabase) =>
  database.transaction(async tx => {
    await setupSummaryRetentionSchema(tx);
    await setupConversationArtifactSchema(tx);
  });

async function saveLinkedTurns(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const sessionId = 'session';
  const createdAt = '2026-11-06T00:00:00.000Z';
  const artifact = (id: string): ConversationArtifact => ({
    id,
    sessionId,
    createdAt,
    question: 'Synthetic question',
    answer: 'Synthetic answer',
    providerId: 'test',
    modelId: 'test',
    status: 'complete',
    sources: [],
    citations: [],
  });
  await storage.createSession(sessionId, await storage.currentGeneration());
  await storage.append(artifact('parent'));
  await storage.append({
    ...artifact('child'),
    priorDialogue: [
      { question: 'Synthetic question', answer: 'Synthetic answer' },
    ],
    historicalDialogueParents: [{ id: 'parent', createdAt }],
  });
  expect(
    (
      await database.execute(
        'SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind=? AND record_id=?',
        ['generated_conversation', 'parent'],
      )
    ).rows,
  ).toEqual([{ artifact_id: 'child' }]);
}

test.each(['archive-first', 'summary-first'] as const)(
  'actual shared reverse source lookup exists after either first owner and is idempotent: %s',
  async mode => {
    const f = await openMigratedMemoryDatabase();
    const { database } = f;
    try {
      expect(await schema(database)).toEqual([]);
      if (mode === 'archive-first')
        await createConversationArtifactStorage(database).currentGeneration();
      else await database.transaction(setupSummaryRetentionSchema);
      expect(await schema(database)).toEqual(installed);
      await saveLinkedTurns(database);
      const before = await rows(database);
      expect(before).not.toEqual([]);
      await canonical(database);
      const version = await cookie(database);
      await canonical(database);
      expect(await cookie(database)).toEqual(version);
      expect(await schema(database)).toEqual(installed);
      expect(await rows(database)).toEqual(before);
    } finally {
      f.close();
    }
  },
);

test('standalone Conversation installs the missing legacy reverse index without changing existing edges', async () => {
  const f = await openMigratedMemoryDatabase();
  const { database } = f;
  try {
    await saveLinkedTurns(database);
    const before = await rows(database);
    await database.execute('DROP INDEX conversation_artifact_source_identity');
    expect(await schema(database)).toEqual([]);
    const version = await cookie(database);
    await createConversationArtifactStorage(database).currentGeneration();
    expect(await schema(database)).toEqual(installed);
    expect(await rows(database)).toEqual(before);
    expect(await cookie(database)).not.toEqual(version);
    const repaired = await cookie(database);
    await createConversationArtifactStorage(database).currentGeneration();
    expect(await cookie(database)).toEqual(repaired);
    expect(await rows(database)).toEqual(before);
  } finally {
    f.close();
  }
});
