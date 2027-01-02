import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import type { DB } from '../officialDatabaseClient';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { guardCanonicalConnection } from '../canonicalLocalStartup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import {
  completedToolEvent,
  startedToolEvent,
  syntheticTurn,
} from './toolAppendAttributionFixture';

export const syntheticSourceRecord = {
  id: 'synthetic-source-0',
  sourceKind: 'audio_recording' as const,
  recordedAt: '2026-11-05T10:00:00Z',
  ingestedAt: '2026-11-05T10:00:00Z',
  effectiveAt: '2026-11-05T10:00:00Z',
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
  title: 'Synthetic recording',
};
export const syntheticObservation = healthObservation(
  'synthetic-tool-observation',
  'heart_rate',
  '2026-10-01T00:00:00Z',
);

/**
 * A file-backed synthetic store behind the production canonical wrappers:
 * the shipping the native owner JS scheduler, `guardCanonicalConnection` and its
 * exclusive native-settlement admission. SQL runs on Node's JS thread, so
 * durations show scheduling and admission, not SQLCipher or device speed.
 */
export async function openConversationToolLoadStore() {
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
  const database = guardCanonicalConnection(
    {
      ...raw,
      selectOwnedTransactions: () => {},
      transactionWithSettlement,
      closeOwnedPhysical: async () => {},
    } as unknown as DB,
    () => {},
  ) as unknown as SqlDatabase & DB;
  await raw.execute('PRAGMA journal_mode = WAL');
  await prepareBorrowedDatabase(database);
  // One commit, as in the app. Alone, each of its statements waits for the disk.
  await database.transaction(ensureHealthContextGeneration);
  const records = createRecordRepository(database);
  await records.put('health_observation', syntheticObservation);
  await records.put('source_record', syntheticSourceRecord);
  const conversation = createConversationArtifactStorage(database);
  await conversation.createSession(
    syntheticTurn.sessionId,
    await conversation.currentGeneration(),
  );
  return { f, database, records, conversation };
}

type Store = Awaited<ReturnType<typeof openConversationToolLoadStore>>;

/**
 * A synthetic Conversation request that keeps calling a local tool: each call
 * records its started event, holds a tool read transaction, and records its
 * terminal event. It never waits for a reader and is never cancelled by one.
 */
export function runSyntheticToolCalls(
  store: Store,
  options: { holdReadMs?: number } = {},
) {
  let stopped = false;
  let calls = 0;
  const revision = fingerprint(syntheticObservation);
  const loop = (async () => {
    while (!stopped) {
      const order = calls + 1;
      const callId = `synthetic-call-${order}`;
      await store.conversation.appendToolEvent({
        ...syntheticTurn,
        event: { ...startedToolEvent, callId, order },
      });
      // A local tool read held inside one transaction, as a tool search does.
      await store.database.transaction(async tx => {
        await tx.execute('SELECT id FROM health_observations WHERE id = ?', [
          syntheticObservation.id,
        ]);
        if (options.holdReadMs)
          await new Promise(resolve => setTimeout(resolve, options.holdReadMs));
      });
      const completed = completedToolEvent({
        id: syntheticObservation.id,
        revision,
      });
      await store.conversation.appendToolEvent({
        ...completed,
        event: { ...completed.event, callId, order },
      });
      calls++;
      // Yield one macrotask between calls as model streaming does.
      await new Promise<void>(resolve => setImmediate(() => resolve()));
    }
  })();
  return {
    calls: () => calls,
    async stop() {
      stopped = true;
      await loop;
    },
  };
}
