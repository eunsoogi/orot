import type { SqlDatabase, SqlTransaction } from '@orot/storage';
import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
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
} from '../testSupport/promptCheckpointSessions';

/**
 * Interrupts once, two microtasks after the checkpoint INSERT resolves: after
 * the publisher's last check can run, before a deferred commit would. Every
 * later statement on the writer first lets a second connection read the
 * route, recording what another reader could observe at that moment.
 */
function interruptAfterInsertWithReader(
  database: SqlDatabase,
  interrupt: () => void,
  observe: () => Promise<void>,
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
        queueMicrotask(() => queueMicrotask(interrupt));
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
      return database.transaction(tx => operation(wrap(tx)));
    },
  } as SqlDatabase;
}

test.each(['owner retirement', 'cancellation'] as const)(
  'no other connection ever sees a replacement interrupted by %s, before or after reopening',
  async interruption => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-prompt-checkpoint-read-'));
    const path = join(dir, 'synthetic.db');
    try {
      const writer = await sessionFixture(path);
      const reader = await healthContextFixture(undefined, path);
      try {
        for (let n = 1; n <= 8; n++) await writer.append(`turn-${n}`, n);
        expect(await publishPrefix(writer.storage, writer.session, 2)).toBe(
          'published',
        );
        const readerStorage = createConversationArtifactStorage(
          reader.database,
        );
        const seen: unknown[] = [];
        const observe = async () => {
          const read = await readerStorage.readPromptCheckpoint(
            writer.session.id,
            0,
            route,
            signal,
          );
          seen.push(
            read.status === 'current' ? read.prefix.count : read.status,
          );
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
            payload: 'Replacement synthetic summary.',
            createdAt: '2026-12-15T00:00:00.000Z',
          },
          controller.signal,
        );
        await observe();
        const expected = result === 'published' ? 4 : 2;
        // Either the write committed before the interruption and is reported,
        // or it never became visible to any reader at all.
        expect(seen.every(count => count === expected)).toBe(true);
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
        expect(read.status).toBe('current');
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
