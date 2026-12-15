import type { SqlDatabase, SqlTransaction } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  createConversationPromptCheckpoints,
  promptPrefixWitness,
} from '../conversationPromptSession';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  publishPrefix,
  route,
  sessionFixture,
  signal,
  withPromptCheckpointFile,
} from '../testSupport/promptCheckpointSessions';

/**
 * Interrupt at the INSERT microtask boundary or just after the callback.
 * A raw SELECT on an independent connection can observe committed rows even
 * while the writer holds the lock that would block another BEGIN IMMEDIATE.
 */
function interruptAfterInsertWithReader(
  database: SqlDatabase,
  interrupt: () => void,
  observe: () => Promise<void>,
  afterCallback: boolean,
) {
  let inserted = false;
  const wrap = (tx: SqlTransaction): SqlTransaction => ({
    ...tx,
    commit: () => tx.commit(),
    rollback: () => tx.rollback(),
    async execute(query, parameters) {
      const result = await tx.execute(query, parameters);
      if (!inserted && query.includes('INTO conversation_prompt_checkpoints')) {
        inserted = true;
        // Two microtask hops, as before, without the host-only queueMicrotask global.
        if (!afterCallback)
          Promise.resolve().then(() => {
            Promise.resolve().then(interrupt);
          });
      }
      return result;
    },
  });
  return {
    ...database,
    async execute(query, parameters) {
      if (inserted) await observe();
      return database.execute(query, parameters);
    },
    transaction: async operation => {
      if (inserted) await observe();
      return database.transaction(async tx => {
        await operation(wrap(tx));
        if (afterCallback && inserted) {
          await observe();
          interrupt();
        }
      });
    },
  } as SqlDatabase;
}

test.each([
  ['owner retirement', false],
  ['cancellation', false],
  ['owner retirement', true],
  ['cancellation', true],
] as const)(
  'a second reader sees the committed prefix at %s and after reopen (after callback: %s)',
  (interruption, afterCallback) =>
    withPromptCheckpointFile(async path => {
      const replacement = 'Replacement synthetic summary.';
      const original = 'Synthetic summary of the covered prefix.';
      let expected = { covered_count: 2, payload: original };
      const writer = await sessionFixture(path);
      const reader = await healthContextFixture(undefined, path);
      try {
        for (let n = 1; n <= 8; n++) await writer.append(`turn-${n}`, n);
        expect(await publishPrefix(writer.storage, writer.session, 2)).toBe(
          'published',
        );
        const seen: unknown[] = [];
        const observe = async () => {
          const { rows } = await reader.database.execute(
            'SELECT covered_count, payload FROM conversation_prompt_checkpoints',
          );
          seen.push(rows);
        };
        const turns = await writer.storage.readEligiblePromptSession(
          writer.session.id,
          0,
          signal,
        );
        let current = true;
        const controller = new AbortController();
        const store = createConversationPromptCheckpoints(
          interruptAfterInsertWithReader(
            writer.fixture.database,
            () =>
              interruption === 'owner retirement'
                ? (current = false)
                : controller.abort(),
            observe,
            afterCallback,
          ),
          async () => {},
          () => current,
        );
        const result = await store.publishPromptCheckpoint(
          {
            sessionId: writer.session.id,
            version: 0,
            routeKey: route,
            prefix: promptPrefixWitness(turns!, 4),
            payloadKind: 'local_summary',
            payload: replacement,
            createdAt: '2026-12-15T00:00:00.000Z',
          },
          controller.signal,
        );
        await observe();
        if (afterCallback) {
          // A deferred commit would still show the old two-turn row here.
          expect(result).toBe('published');
          expect(seen[0]).toEqual([{ covered_count: 4, payload: replacement }]);
          expect(seen).toHaveLength(2);
        }
        if (result === 'published')
          expected = { covered_count: 4, payload: replacement };
        for (const snapshot of seen) expect(snapshot).toEqual([expected]);
        expect(['published', 'cancelled', 'owner_changed']).toContain(result);
      } finally {
        reader.close();
        writer.fixture.close();
      }
      const reopened = await healthContextFixture(undefined, path);
      try {
        const read = await createConversationArtifactStorage(
          reopened.database,
        ).readPromptCheckpoint('synthetic-session', 0, route, signal);
        expect(read).toMatchObject({
          status: 'current',
          prefix: { count: expected.covered_count },
          payload: expected.payload,
        });
      } finally {
        reopened.close();
      }
    }),
);
