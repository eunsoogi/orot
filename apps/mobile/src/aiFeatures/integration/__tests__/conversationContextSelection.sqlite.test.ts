import {
  prepareConversationContext,
  type ConversationContextPorts,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  type PromptSession as Session,
  publishPrefix,
  sessionFixture,
  withPromptSessionConnections,
  signal,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { conversationContextHistory } from '../conversationContextHistory';
import { createConversationContextPorts } from '../conversationContextPorts';

const gemini = 'gemini-api:model-a:epoch-1';
const claude = 'anthropic-api:model-b:epoch-2';
const summary = (text: string) => ({ status: 'summary' as const, text });
const ports = (
  target: Session,
  routeKey: string,
  summarize: ConversationContextPorts['summarize'],
  limit = 4,
) =>
  createConversationContextPorts({
    ...target,
    routeKey,
    fits: context => context.turns.length <= limit,
    summarize,
  });
const run = (target: Session, routeKey: string, text: string) =>
  prepareConversationContext(
    ports(target, routeKey, async () => summary(text)),
    signal,
  );

async function rows(db: SqlDatabase) {
  return (
    await db.execute(
      'SELECT route_key, covered_count, payload FROM conversation_prompt_checkpoints ORDER BY session_id',
    )
  ).rows;
}

test.each([false, true])(
  'rejects late Gemini without replacing the latest selection (already switched back: %s)',
  async switchedBack => {
    const route = switchedBack ? gemini : claude;
    const payload = switchedBack ? 'fresh Gemini' : 'fresh Claude';
    const expected = [{ route_key: route, covered_count: 16, payload }];
    await withPromptSessionConnections(
      async (first, second, db) => {
        const original = await db.execute(
          'SELECT * FROM conversation_artifacts ORDER BY id',
        );
        const pending = ports(first, gemini, async () => {
          expect(await run(second, claude, 'fresh Claude')).toMatchObject({
            mode: 'compacted',
          });
          if (switchedBack)
            expect(await run(second, gemini, payload)).toMatchObject({
              mode: 'compacted',
            });
          expect(await rows(db)).toEqual(expected);
          return summary('late Gemini');
        });
        const late = await prepareConversationContext(pending, signal);
        expect(await rows(db)).toEqual(expected);
        expect(late).toEqual({
          status: 'unavailable',
          reason: 'owner_changed',
        });
        expect(conversationContextHistory(late)).toBeNull();
        expect(
          await db.execute('SELECT * FROM conversation_artifacts ORDER BY id'),
        ).toEqual(original);
      },
      async (target, db) => {
        expect(await rows(db)).toEqual(expected);
        const reused = await run(target, route, 'unexpected');
        expect(reused).toMatchObject({
          mode: 'checkpoint',
          summaryRequests: 0,
        });
        const history = conversationContextHistory(reused);
        expect(history?.priorDialogueSummary).toBe(payload);
        expect(history?.historicalDialogueParents.map(turn => turn.id)).toEqual(
          ['turn-17', 'turn-18', 'turn-19', 'turn-20'],
        );
        if (!switchedBack) {
          const back = await run(target, gemini, 'new Gemini');
          expect(back).toMatchObject({ mode: 'compacted', summaryRequests: 1 });
          expect(await rows(db)).toEqual([
            { route_key: gemini, covered_count: 16, payload: 'new Gemini' },
          ]);
        }
      },
    );
  },
);

test.each(['failed summary', 'settlement after publish'])(
  'a stale read cannot reselect Gemini during %s',
  async stage => {
    await withPromptSessionConnections(async (first, second, db) => {
      const switchRoute = () => run(second, claude, 'fresh Claude');
      const pending = ports(first, gemini, async () => {
        if (stage === 'failed summary') {
          await switchRoute();
          return { status: 'failed' };
        }
        return summary('old Gemini');
      });
      const publish = pending.publish;
      pending.publish = async (...args) => {
        const result = await publish(...args);
        await switchRoute();
        return result;
      };
      const late = await prepareConversationContext(pending, signal);
      expect(await rows(db)).toEqual([
        { route_key: claude, covered_count: 16, payload: 'fresh Claude' },
      ]);
      expect(conversationContextHistory(late)).toBeNull();
    });
  },
);

test('a full verbatim request still retires the in-flight route without a new checkpoint', async () => {
  await withPromptSessionConnections(async (first, second, db) => {
    const pending = ports(first, gemini, async () => {
      const summarize = jest.fn();
      const full = ports(second, claude, summarize, 20);
      expect(await prepareConversationContext(full, signal)).toMatchObject({
        mode: 'full',
        summaryRequests: 0,
      });
      expect(summarize).not.toHaveBeenCalled();
      return summary('late Gemini');
    });
    await prepareConversationContext(pending, signal);
    expect(await rows(db)).toEqual([]);
    expect(await run(second, gemini, 'fresh')).toMatchObject({
      mode: 'compacted',
    });
  });
});

test.each(['session', 'all'])(
  'explicit %s discard retires an in-flight summary',
  async scope => {
    await withPromptSessionConnections(async (first, second, db) => {
      const pending = ports(first, gemini, async () => {
        await second.storage.discardPromptCheckpoints(
          scope === 'session' ? first.session.id : undefined,
        );
        return summary('discarded');
      });
      await prepareConversationContext(pending, signal);
      expect(await rows(db)).toEqual([]);
    });
  },
);

test('another session can change routes without invalidating a pending summary', async () => {
  await withPromptCheckpointFile(async path => {
    const target = await sessionFixture(path);
    const other = {
      storage: target.storage,
      session: { id: 'synthetic-other', version: 0 },
    };
    try {
      for (let n = 1; n <= 20; n++) {
        await target.append(`turn-${n}`, n);
        await target.append(`other-${n}`, n, { sessionId: other.session.id });
      }
      const pending = ports(target, gemini, async input => {
        expect(input.turns.every(turn => turn.id.startsWith('turn-'))).toBe(
          true,
        );
        await run(other, gemini, 'other old');
        await run(other, claude, 'other new');
        return summary('first');
      });
      expect(await prepareConversationContext(pending, signal)).toMatchObject({
        mode: 'compacted',
      });
      expect(await rows(target.fixture.database)).toEqual([
        { route_key: claude, covered_count: 16, payload: 'other new' },
        { route_key: gemini, covered_count: 16, payload: 'first' },
      ]);
    } finally {
      target.fixture.close();
    }
  });
});

test.each(['owner_changed', 'cancelled'])(
  'rejects a delayed result after %s before publication',
  async reason => {
    await withPromptSessionConnections(async (first, second, db) => {
      let current = true;
      const controller = new AbortController();
      const storage = createConversationArtifactStorage(db, () => current);
      const pending = ports({ ...second, storage }, gemini, async () => {
        if (reason === 'cancelled') controller.abort();
        else current = false;
        return summary('retired');
      });
      expect(
        await prepareConversationContext(pending, controller.signal),
      ).toEqual({
        status: 'unavailable',
        reason,
      });
      expect(await rows(db)).toEqual([]);
      expect(await run(first, gemini, 'fresh')).toMatchObject({
        mode: 'compacted',
      });
    });
  },
);

test('an old database with two unbound summaries cannot restore either on selection', async () => {
  await withPromptSessionConnections(
    async ({ storage, session }, second, db) => {
      for (const key of [gemini, claude])
        expect(await publishPrefix(storage, session, 16, key)).toBe(
          'published',
        );
      expect(await rows(db)).toHaveLength(2);
      expect(await run(second, gemini, 'new')).toMatchObject({
        mode: 'compacted',
      });
      expect(await publishPrefix(storage, session, 16, gemini)).toBe(
        'owner_changed',
      );
      expect(await rows(db)).toEqual([
        { route_key: gemini, covered_count: 16, payload: 'new' },
      ]);
    },
  );
});
