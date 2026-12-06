import { createNotificationHistoryRetry } from '../notificationHistoryRetry';
import type { ConversationSession } from '../conversationSessionTypes';

/* A held notification retries a failed first History read of its own
 * Conversation through the same choice as the visible Retry control, once
 * per delivery, and never through another Conversation. */

type Row = Partial<ConversationSession> & { id: number };

function sessions(rows: Row[], activeId = rows[0]!.id) {
  let snapshot = { activeId, sessions: rows as ConversationSession[] };
  const listeners = new Set<() => void>();
  const store = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retryRestore: jest.fn(async () => {}),
    synchronizeModel: jest.fn(async () => {}),
  };
  const publish = (next: Row[], active = snapshot.activeId) => {
    snapshot = { activeId: active, sessions: next as ConversationSession[] };
    listeners.forEach(listener => listener());
  };
  return { store, publish, listeners };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const held = async () => true;

test('retries its own failed read once, following the root re-created by selection', async () => {
  const { store, publish, listeners } = sessions([
    { id: 1, modelSelectionPending: true },
  ]);
  const retry = createNotificationHistoryRetry(store as never);
  const target = () => {
    const ids = store.getSnapshot().sessions.map(row => row.id);
    return ids.includes(1) ? 1 : ids.includes(3) ? 3 : undefined;
  };
  retry.watch('tap', { target, held });
  publish([{ id: 3, restoring: true }], 3);
  expect(store.retryRestore).not.toHaveBeenCalled();
  publish([{ id: 3, restoreFailed: true }], 3);
  await settle();
  expect(store.retryRestore).toHaveBeenCalledWith(3, undefined);
  expect(listeners.size).toBe(0);
  // The same delivery never retries again, so a repeated failure stays shown.
  retry.watch('tap', { target, held });
  publish([{ id: 3, restoreFailed: true }], 3);
  await settle();
  expect(await retry.now('tap', 3)).toBe(false);
  expect(store.retryRestore).toHaveBeenCalledTimes(1);
});

test('a failed selection reselects only while its Conversation is shown', async () => {
  const shown = sessions([{ id: 1, modelSelectionFailed: true }]);
  createNotificationHistoryRetry(shown.store as never).watch('tap', {
    target: () => 1,
    held,
  });
  await settle();
  expect(shown.store.synchronizeModel).toHaveBeenCalledWith(true);
  // A reply to hidden A never reselects through the active, busy B.
  const hidden = sessions(
    [
      { id: 1, modelSelectionFailed: true },
      { id: 2, busy: true },
    ],
    2,
  );
  const reply = createNotificationHistoryRetry(hidden.store as never);
  expect(await reply.now('reply', 1)).toBe(false);
  expect(await reply.now('reply-b', 2)).toBe(false);
  expect(hidden.store.synchronizeModel).not.toHaveBeenCalled();
  expect(hidden.store.retryRestore).not.toHaveBeenCalled();
});

test('switching to another Conversation stops the watch, even if both fail later', async () => {
  const { store, publish, listeners } = sessions([
    { id: 1, modelSelectionPending: true },
    { id: 2 },
  ]);
  createNotificationHistoryRetry(store as never).watch('tap', {
    target: () => 1,
    held,
  });
  publish([{ id: 1, modelSelectionPending: true }, { id: 2 }], 2);
  expect(listeners.size).toBe(0);
  publish([{ id: 1 }, { id: 2, modelSelectionFailed: true }], 2);
  publish([{ id: 1, restoreFailed: true }, { id: 2 }], 1);
  await settle();
  expect(store.retryRestore).not.toHaveBeenCalled();
  expect(store.synchronizeModel).not.toHaveBeenCalled();
});

test('dismissal, release and cancellation never retry', async () => {
  const failedRow = [{ id: 1, restoreFailed: true }];
  const dismissed = sessions(failedRow);
  createNotificationHistoryRetry(dismissed.store as never).watch('tap', {
    target: () => 1,
    held: async () => false,
  });
  await settle();
  expect(dismissed.listeners.size).toBe(0);
  const { store, publish, listeners } = sessions([
    { id: 1, modelSelectionPending: true },
  ]);
  const retry = createNotificationHistoryRetry(store as never);
  retry.watch('released', { target: () => 1, held });
  retry.release('released');
  const controller = new AbortController();
  retry.watch('cancelled', {
    target: () => 1,
    held,
    signal: controller.signal,
  });
  controller.abort();
  expect(listeners.size).toBe(0);
  publish(failedRow);
  await settle();
  expect(await retry.now('busy', 1, controller.signal)).toBe(false);
  publish([{ id: 1 }]);
  expect(await retry.now('ready', 1)).toBe(false);
  for (const value of [dismissed.store, store]) {
    expect(value.retryRestore).not.toHaveBeenCalled();
    expect(value.synchronizeModel).not.toHaveBeenCalled();
  }
});
