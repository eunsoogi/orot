import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createDailyReminderConversation } from '../dailyReminderConversation';
import { createDailyReminderDestination } from '../dailyReminderDestination';
import {
  createDailyReminderDelivery,
  parseDailyReminderEntry,
  registerDailyReminderConsumer,
} from '../dailyReminderDelivery';
import { dailyReminderIntentStore } from '../dailyReminderIntentStore';
import type { SavedDailyReminderEntry } from '../dailyReminderDestination';

/* Synthetic SQLite host for a held Daily Summary reminder tap and a reply
 * notification. Counting doubles replace the model lookup; no model runs. */

export const at = '2026-11-16T00:00:00.000Z';
export const model = { providerId: 'synthetic', modelId: 'a' };
export const settle = async () => {
  for (let i = 0; i < 24; i++) await new Promise(r => setTimeout(r, 0));
};
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

export async function host(attachA = true) {
  const f = await setup();
  const transaction = f.database.transaction.bind(f.database);
  let queue: Promise<unknown> = Promise.resolve();
  // The app's native connection queues transactions; the test SQLite does not.
  f.database.transaction = work => {
    const run = queue.then(() => transaction(work));
    queue = run.catch(() => {});
    return run;
  };
  const durable = async (name: string, saved = model) => {
    const lease = await f.storage.continuousSession(
      saved,
      name,
      at,
      new AbortController().signal,
    );
    const turn = { id: `${name}-answer`, sessionId: lease.id, question: 'Q' };
    await f.storage.startRequest({
      ...turn,
      createdAt: at,
      sessionVersion: lease.version,
    });
    await f.storage.append({
      ...turn,
      ...saved,
      createdAt: at,
      answer: `Synthetic answer ${name}`,
      status: 'complete',
      sources: [],
    });
    return lease;
  };
  const a = await durable('synthetic-a');
  const lookup = jest.fn(async (_signal: AbortSignal) => ({ ...a, model }));
  const display = jest.fn(
    conversationSavedHistoryDisplayOption(async () => f.storage)!,
  );
  const store = createConversationSessions({
    ...f.options,
    continuousSession: lookup,
    readSavedHistoryDisplay: display,
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
  });
  const retries: number[] = [];
  const retryRestore = store.retryRestore;
  store.retryRestore = (id, signal) => {
    retries.push(id);
    return retryRestore(id, signal);
  };
  if (attachA) await store.attachExisting(a.id, a.version, at, true);
  const tables = async () =>
    JSON.stringify(
      await Promise.all(
        ['conversation_requests', 'conversation_task_cards'].map(
          async t => (await f.database.execute(`SELECT * FROM ${t}`)).rows,
        ),
      ),
    );
  const close = () => {
    store.dispose();
    f.store.dispose();
    f.close();
  };
  return { f, a, store, lookup, display, retries, durable, tables, close };
}
export type Host = Awaited<ReturnType<typeof host>>;

/** A first live tap: the entry carries no owner; the intent store is real. */
export function daily(h: Host) {
  const raw = {
    kind: 'daily_report',
    deliveryTimestamp: String((Date.now() - 5_000) / 1000),
  };
  let saved: SavedDailyReminderEntry | null = null;
  const write = async (value: SavedDailyReminderEntry) => {
    saved = value;
  };
  const spies = [
    jest.spyOn(dailyReminderIntentStore, 'write').mockImplementation(write),
    jest
      .spyOn(dailyReminderIntentStore, 'read')
      .mockImplementation(async () => saved),
  ];
  const inbox = [raw];
  const abort = new AbortController();
  const claim = jest.fn(async () => true);
  const ack = jest.fn(async () => {
    inbox.shift();
  });
  const destination = createDailyReminderDestination({
    read: async () => saved,
    write,
    consumeOnOpened: true,
    open: createDailyReminderConversation({
      sessions: h.store,
      retention: h.f.options.retention,
      controller: createNavigationController<AppNavigationRoute>('root'),
      confirm: async () => 'approved',
      openRoot: () => true,
      signal: abort.signal,
      claimPrompt: claim,
      promptAllowed: () => true,
      capturePromptRoot: () => () => true,
    }),
  });
  const unregister = registerDailyReminderConsumer(destination.accept);
  const deliver = createDailyReminderDelivery({
    consume: async () => inbox[0] ?? null,
    acknowledge: ack,
    alreadyHandled: destination.alreadyHandled,
    confirm: async () => 'approved',
    unavailable: jest.fn(),
    onBusy: jest.fn(),
  });
  expect(parseDailyReminderEntry(raw)?.conversationOwner).toBeUndefined();
  return {
    deliver,
    claim,
    ack,
    owner: () => saved?.entry.conversationOwner,
    close() {
      abort.abort();
      unregister();
      spies.forEach(spy => spy.mockRestore());
    },
  };
}

export async function heldTap(h: Host) {
  const selection = held<never>();
  h.lookup.mockImplementationOnce(() => selection.promise);
  const loading = h.store.synchronizeModel(true);
  const d = daily(h);
  expect(await d.deliver()).toBe(false);
  return { d, selection, loading: loading.catch(() => {}) };
}
