declare const process: { hrtime: { bigint(): bigint } };
declare const require: (name: string) => any;
const { setImmediate: nextTurn } = require('node:timers');
import type { DB } from '@op-engineering/op-sqlite';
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
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { page } from '../../healthkit/commonObservations/testSupport/sync';
import type { HealthKitNativeModule } from '../../healthkit/types';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { guardCanonicalConnection } from '../canonicalLocalStartup';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';
import { configureScreenReads } from '../committedScreenRead';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import {
  startedToolEvent,
  syntheticTurn,
} from './toolAppendAttributionFixture';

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
 * and the shipping op-sqlite JS scheduler with one FIFO per connection.
 * SQL runs on Node's JS thread: numbers show queueing and admission, not
 * SQLCipher or device speed.
 */
export async function openScreenReadStore(journal: JournalMode) {
  const f = openOpSqliteFileQueue();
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
  await ensureHealthContextGeneration(database);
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

let workoutOffset = 0;
function workoutPage(count: number) {
  const offset = workoutOffset;
  workoutOffset += count;
  return Array.from({ length: count }, (_, index) => {
    const seq = offset + index;
    const startMs = Date.UTC(2025, 0) + seq * 3_600_000;
    return healthKitSample('workouts', {
      id: '00000000-0000-4000-8000-' + seq.toString(16).padStart(12, '0'),
      startDate: new Date(startMs).toISOString(),
      endDate: new Date(startMs + 30 * 60_000).toISOString(),
      value: 30,
    });
  });
}

/** Commits one page of new HealthKit workouts through the production sync. */
export function commitWorkoutPage(store: ScreenReadStore, count = 200) {
  const samples = workoutPage(count);
  return syncCommonObservationChanges({
    feature: 'workouts',
    repository: store.repository,
    healthKit: {
      querySampleChanges: (async () =>
        page({
          addedSamples: samples,
          cursor: `page-${workoutOffset}`,
          hasMore: false,
        })) as HealthKitNativeModule['querySampleChanges'],
    },
    permissionPreviouslyRequested: true,
    now: () => new Date(Date.UTC(2026, 11, 2) + workoutOffset).toISOString(),
  });
}

let turnOrder = 0;
/** One Conversation write: a tool event appended to the synthetic session. */
export function appendConversationTurn(store: ScreenReadStore) {
  turnOrder++;
  return store.conversation.appendToolEvent({
    ...syntheticTurn,
    event: {
      ...startedToolEvent,
      callId: `synthetic-call-${turnOrder}`,
      order: turnOrder,
    },
  });
}

const isWrite = (query: string) =>
  /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(query);
/** Monotonic high-resolution clock; Jest's RN preset coarsens performance.now. */
export const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Holds a 200-workout page open: its second write statement on the native
 * worker waits `holdMs` before running. While held, the page owns the
 * writer connection inside its transaction, as a slow device commit does.
 * Resolves `held` when the hold starts and records the COMMIT time.
 */
export function holdWorkoutPage(store: ScreenReadStore, holdMs: number) {
  let started!: () => void;
  const held = new Promise<void>(resolve => (started = resolve));
  let holding = true;
  let writes = 0;
  let committedAt: number | undefined;
  // Hold before the second write: the page has already written a row, so its
  // transaction owns the writer and SQLite's write lock, as on a device.
  store.f.delayWorker(async query => {
    if (!holding || !isWrite(query) || ++writes < 2) return;
    holding = false;
    started();
    await sleep(holdMs);
  });
  const onControl = (query: string) => {
    if (/^COMMIT/i.test(query) && committedAt === undefined)
      committedAt = now();
  };
  store.f.observeControl(onControl);
  store.f.observeSubmit(onControl);
  const done = commitWorkoutPage(store).finally(() => {
    store.f.delayWorker(undefined);
    store.f.observeControl(undefined);
    store.f.observeSubmit(undefined);
  });
  return { held, done, committedAt: () => committedAt };
}

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
export const round = (value: number) => Math.round(value * 100) / 100;
export { sleep };

/**
 * Installs the production screen reader for `store`: one read-only connection
 * to the same file that stays open, as `secureDatabase.ts` configures it.
 * Returns how many readers were opened and closed.
 */
export function installScreenReader(
  store: ScreenReadStore,
  options: { failOpen?: () => boolean } = {},
) {
  const counts = { opened: 0, closed: 0, open: 0 };
  let writer: object | null = store.database;
  configureScreenReads({
    currentWriter: () => writer,
    isCurrentOwner: owner => writer !== null && owner === writer,
    readKey: async () => 'synthetic-key',
    open: () => {
      if (options.failOpen?.()) throw new Error('synthetic reader failure');
      counts.opened++;
      counts.open++;
      const reader = readonlyOpen(store.f.filename, () => {});
      return {
        // Like a native worker, each statement answers on a later turn.
        execute: async (sql, bindings) => {
          await new Promise(resolve => nextTurn(resolve));
          return reader.execute(sql, bindings);
        },
        close: () => {
          counts.closed++;
          counts.open--;
          reader.close?.();
        },
      };
    },
  });
  return {
    counts,
    retireWriter() {
      writer = null;
    },
    uninstall() {
      configureScreenReads(undefined);
    },
  };
}
