import type { DB } from '../officialDatabaseClient';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createSelectedMealDeletion } from '../../diet/dietSelectedMealDeletion';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { guardCanonicalConnection } from '../canonicalLocalStartup';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';
import { syntheticTurn } from './toolAppendAttributionFixture';

export type JournalMode = 'DELETE' | 'WAL';
const seededAt = '2026-12-01T00:00:00.000Z';
const mealDate = '2026-12-07';
const sessionCount = 20;
const sourceCount = 20;
const memoryCount = 20;
const turnsPerSession = 5;
export const openedSessionId = 'synthetic-session-0';

async function saveTurn(
  conversation: ReturnType<typeof createConversationArtifactStorage>,
  sessionId: string,
  turn: number,
) {
  const id = `${sessionId}-turn-${turn}`;
  const createdAt = new Date(Date.UTC(2026, 10, 1, 0, turn)).toISOString();
  const question = `Synthetic question ${turn}`;
  await conversation.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    question,
    createdAt,
  });
  await conversation.append({
    id,
    sessionId,
    createdAt,
    question,
    answer: `Synthetic committed answer ${turn}`,
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    status: 'complete',
    sources: [],
    citations: [],
  });
}

/**
 * #4065 measurement store: one synthetic file database behind the production
 * canonical wrapper (`guardCanonicalConnection`, exclusive native settlement)
 * and the shipping the native owner JS scheduler with one FIFO per connection.
 * SQL runs on Node's JS thread: numbers show queueing and admission, not
 * SQLCipher or device speed.
 */
export async function openScreenReadStore(
  journal: JournalMode,
  options: { threaded?: boolean } = {},
) {
  const f = openOpSqliteFileQueue(options);
  const raw = f.database;
  const transactionWithSettlement: NativeSettledTransaction = async (
    operation,
    settle,
  ) => {
    try {
      await raw.transaction(operation);
      settle('committed');
    } catch (error) {
      settle('rolled_back');
      throw error;
    }
  };
  await raw.execute(`PRAGMA journal_mode = ${journal}`);
  const database = guardCanonicalConnection(
    {
      ...raw,
      selectOwnedTransactions: () => {},
      transactionWithSettlement,
      closeOwnedPhysical: async () => {},
    } as unknown as DB,
    () => {},
  ) as unknown as SqlDatabase & DB;
  await prepareBorrowedDatabase(database);
  await database.transaction(ensureHealthContextGeneration);
  const repository = bindProtectedLocalRepositories(
    createRecordRepository(database),
    database,
    () => true,
  );
  const conversation = createConversationArtifactStorage(database);
  const generation = await conversation.currentGeneration();
  await conversation.createSession(syntheticTurn.sessionId, generation);
  for (let i = 0; i < sessionCount; i++) {
    const sessionId = `synthetic-session-${i}`;
    await conversation.createSession(sessionId, generation);
    for (let turn = 0; turn < turnsPerSession; turn++)
      await saveTurn(conversation, sessionId, turn);
  }
  for (let i = 0; i < sourceCount; i++)
    await repository.put('source_record', {
      id: `synthetic-source-${i}`,
      sourceKind: 'medical_document',
      ingestedAt: seededAt,
      title: `Synthetic document ${i}`,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
  const memories = new SqlCipherAgentMemoryStorage(database);
  for (let i = 0; i < memoryCount; i++)
    await memories.append({
      id: `synthetic-memory-${i}`,
      text: `Synthetic memory ${i}`,
      vector: new Float32Array([1]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: 1000 + i,
      reinforcements: 0,
      meta: {
        memoryKey: `synthetic-memory-${i}`,
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
  const photos = [photo('synthetic-meal', 0, hash('b'))];
  await insertMeal(
    database,
    { ...mealWith('synthetic-meal', photos), menuItems: [food()] },
    photos,
  );
  return { f, database, repository, conversation };
}

export type ScreenReadStore = Awaited<ReturnType<typeof openScreenReadStore>>;

const diet = createSelectedMealDeletion({} as never);
/** The production read of each listed screen; resolves with its item count. */
export const screenReads: readonly {
  name: string;
  read: (store: ScreenReadStore) => Promise<number>;
}[] = [
  {
    name: 'historyList',
    read: async s => (await s.conversation.listSessions()).items.length,
  },
  {
    name: 'openSession',
    // Restoration reads the newest page, then the display rows of its ids.
    read: async s => {
      const listed = await s.conversation.list(openedSessionId);
      const shown = await s.conversation.readSessionPresentationMany(
        openedSessionId,
        0,
        listed.items.map(item => item.id),
      );
      return shown.length;
    },
  },
  {
    name: 'recentRecords',
    read: async s =>
      (
        await readCommittedRecentSourcePage(
          s.database,
          undefined,
          new AbortController().signal,
        )
      ).length,
  },
  {
    name: 'savedMemories',
    read: async s =>
      (await readSavedLocalMemoryDatabase(s.database, () => true)).length,
  },
  {
    name: 'dietDay',
    read: async s =>
      (
        await diet.loadDay(s.database, mealDate, {
          from: '2026-12-01',
          to: mealDate,
        })
      ).meals.length,
  },
];
