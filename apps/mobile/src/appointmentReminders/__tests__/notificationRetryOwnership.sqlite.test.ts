import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { readCommittedReply } from '../../replyNotifications/readCommittedReply';
import { createReplyOpen } from '../../replyNotifications/replyOpen';
import { createReplyDestination } from '../../replyNotifications/replyDestination';
import { createDailyReminderConversation } from '../dailyReminderConversation';
import { createDailyReminderDestination } from '../dailyReminderDestination';
import {
  createDailyReminderDelivery,
  parseDailyReminderEntry,
  registerDailyReminderConsumer,
} from '../dailyReminderDelivery';
import type { SavedDailyReminderEntry } from '../dailyReminderDestination';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').missingAccessibilityKeychainMock(),
);

/* An automatic notification History retry is addressed to the notified
 * Conversation A only. Another Conversation B, its in-flight selection and
 * the stored rows stay untouched. Synthetic SQLite rows; no model runs. */

const at = '2026-11-16T00:00:00.000Z';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function held<T>() {
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((_, no) => (reject = no));
  return { promise, reject };
}

async function host() {
  const f = await setup();
  const transaction = f.database.transaction.bind(f.database);
  let queue: Promise<unknown> = Promise.resolve();
  // The app's native connection queues transactions; the test SQLite does not.
  f.database.transaction = work => {
    const run = queue.then(() => transaction(work));
    queue = run.catch(() => {});
    return run;
  };
  const model = { providerId: 'synthetic', modelId: 'a' };
  const a = await f.storage.continuousSession(
    model,
    'synthetic-a',
    at,
    new AbortController().signal,
  );
  await f.storage.createSession(
    'synthetic-b',
    await f.storage.currentGeneration(),
  );
  for (const [id, version] of [
    [a.id, a.version],
    ['synthetic-b', 0],
  ] as const) {
    const turn = {
      id: `${id}-answer`,
      sessionId: id,
      question: 'Q',
      createdAt: at,
    };
    await f.storage.startRequest({ ...turn, sessionVersion: version });
    await f.storage.append({
      ...turn,
      ...model,
      answer: `Synthetic answer ${id}`,
      status: 'complete',
      sources: [],
    });
  }
  const lookup = jest.fn(async (_signal: AbortSignal) => ({ ...a, model }));
  const store = createConversationSessions({
    ...f.options,
    continuousSession: lookup,
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
      async () => f.storage,
    ),
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
  });
  const B = await store.attachExisting('synthetic-b', 0, at, false);
  const A = await store.attachExisting(a.id, a.version, at, true);
  const row = (id: number) =>
    store.getSnapshot().sessions.find(value => value.id === id);
  const rows = async () =>
    JSON.stringify(
      await Promise.all(
        [
          'conversation_artifacts',
          'conversation_requests',
          'conversation_task_cards',
        ].map(
          async table =>
            (await f.database.execute(`SELECT * FROM ${table}`)).rows,
        ),
      ),
    );
  return {
    f,
    A,
    B,
    store,
    lookup,
    row,
    rows,
    lease: { id: a.id, version: a.version, createdAt: at },
    close() {
      store.dispose();
      f.store.dispose();
      f.close();
    },
  };
}

test('a reply to hidden A with a failed selection leaves active B untouched', async () => {
  const h = await host();
  try {
    h.lookup.mockRejectedValueOnce(new Error('Synthetic selection failure'));
    await h.store.synchronizeModel(true);
    expect(h.row(h.A)?.modelSelectionFailed).toBe(true);
    h.store.select(h.B);
    h.store.setDraft(h.B, 'Synthetic B draft');
    const before = {
      b: h.row(h.B),
      rows: await h.rows(),
      lookups: h.lookup.mock.calls.length,
    };
    const open = createReplyOpen({
      sessions: h.store,
      retention: h.f.options.retention,
      controller: createNavigationController<AppNavigationRoute>('root'),
      confirm: async () => 'approved',
      canEnter: () => true,
      read: identity => readCommittedReply(h.f.storage, identity),
    });
    const id = `${h.lease.id}-answer`;
    await createReplyDestination({
      open,
      consume: async () => ({
        requestId: id,
        sessionId: h.lease.id,
        messageId: id,
        sessionVersion: String(h.lease.version),
      }),
      acknowledge: async () => {},
      unavailable: jest.fn(),
    })();
    await tick();
    // No reselection ran through B, so B's selection and requests continue.
    expect(h.lookup).toHaveBeenCalledTimes(before.lookups);
    expect(h.row(h.B)).toEqual(before.b);
    expect(h.store.getSnapshot().activeId).toBe(h.B);
    expect(await h.rows()).toBe(before.rows);
  } finally {
    h.close();
  }
});

test.each([false, true])(
  'held daily A never retries B after a switch (dismissed %s)',
  async dismissed => {
    const h = await host();
    const timestamp = String((Date.now() - 5_000) / 1000);
    const raw = { kind: 'daily_report', deliveryTimestamp: timestamp };
    const entry = {
      ...parseDailyReminderEntry(raw)!,
      conversationOwner: h.lease,
    };
    let saved: SavedDailyReminderEntry = { entry, active: true };
    const inbox = [raw];
    const abort = new AbortController();
    const claim = jest.fn(async () => true);
    const ack = jest.fn(async () => {
      inbox.shift();
    });
    const open = createDailyReminderConversation({
      sessions: h.store,
      retention: h.f.options.retention,
      controller: createNavigationController<AppNavigationRoute>('root'),
      confirm: async () => 'approved',
      openRoot: () => true,
      signal: abort.signal,
      claimPrompt: claim,
      promptAllowed: () => true,
      capturePromptRoot: () => () => true,
      isHeld: async key => saved.active && saved.entry.entryKey === key,
    });
    const destination = createDailyReminderDestination({
      read: async () => saved,
      write: async value => {
        saved = value;
      },
      open,
      consumeOnOpened: true,
    });
    const unregister = registerDailyReminderConsumer(destination.accept);
    const aSelection = held<never>();
    const bSelection = held<never>();
    try {
      h.lookup.mockImplementationOnce(() => aSelection.promise);
      const aLoading = h.store.synchronizeModel(true);
      const deliver = createDailyReminderDelivery({
        consume: async () => inbox[0] ?? null,
        acknowledge: ack,
        alreadyHandled: destination.alreadyHandled,
        confirm: async () => 'approved',
        unavailable: jest.fn(),
        onBusy: jest.fn(),
      });
      expect(await deliver()).toBe(false);
      const before = await h.rows();
      if (dismissed) await destination.dismiss(entry.entryKey);
      h.store.select(h.B);
      h.lookup.mockImplementationOnce(() => bSelection.promise);
      const bLoading = h.store.synchronizeModel(true);
      aSelection.reject(new Error('Synthetic retired A selection'));
      bSelection.reject(new Error('Synthetic B read failure'));
      await Promise.all([aLoading, bLoading]);
      await tick();
      await tick();
      // Only the two explicit selections ran; B keeps its visible failure.
      expect(h.lookup).toHaveBeenCalledTimes(2);
      expect(h.row(h.B)?.modelSelectionFailed).toBe(true);
      expect(claim).not.toHaveBeenCalled();
      expect(ack).not.toHaveBeenCalled();
      expect(await h.rows()).toBe(before);
    } finally {
      abort.abort();
      unregister();
      h.close();
    }
  },
);
