import { createNotificationHistoryRetry } from '../notificationHistoryRetry';
import type { ConversationSession } from '../conversationSessionTypes';

/* A held notification retries a failed first History read through the same
 * choice as the visible Retry control, once per delivery. */

function sessions(initial: Partial<ConversationSession>) {
  let snapshot = {
    activeId: 1,
    sessions: [{ id: 1, ...initial } as ConversationSession],
  };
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
  const publish = (id: number, change: Partial<ConversationSession>) => {
    snapshot = { activeId: id, sessions: [{ id, ...change } as never] };
    listeners.forEach(listener => listener());
  };
  return { store, publish, listeners };
}

test('waits for the shown History to settle, then retries a failed read once', async () => {
  const { store, publish, listeners } = sessions({ restoring: true });
  const retry = createNotificationHistoryRetry(store as never);
  retry.watch('tap');
  expect(store.retryRestore).not.toHaveBeenCalled();
  // Selection replaced the held row; the shown Conversation is retried.
  publish(2, { restoreFailed: true });
  await Promise.resolve();
  expect(store.retryRestore).toHaveBeenCalledWith(2, undefined);
  expect(listeners.size).toBe(0);
  // The same delivery never retries again, so a repeated failure stays shown.
  retry.watch('tap');
  publish(2, { restoreFailed: true });
  expect(await retry.now('tap', 2)).toBe(false);
  expect(store.retryRestore).toHaveBeenCalledTimes(1);
});

test('a failed selection reselects, as the History Retry control does', async () => {
  const { store } = sessions({ modelSelectionFailed: true });
  createNotificationHistoryRetry(store as never).watch('tap');
  await Promise.resolve();
  expect(store.synchronizeModel).toHaveBeenCalledWith(true);
  expect(store.retryRestore).not.toHaveBeenCalled();
});

test('usable History, release and cancellation never retry', async () => {
  const { store, publish, listeners } = sessions({
    modelSelectionPending: true,
  });
  const retry = createNotificationHistoryRetry(store as never);
  retry.watch('released');
  retry.release('released');
  const controller = new AbortController();
  retry.watch('cancelled', controller.signal);
  controller.abort();
  expect(listeners.size).toBe(0);
  publish(1, { restoreFailed: true });
  expect(await retry.now('busy', 1, controller.signal)).toBe(false);
  publish(1, {});
  expect(await retry.now('ready', 1)).toBe(false);
  expect(store.retryRestore).not.toHaveBeenCalled();
  expect(store.synchronizeModel).not.toHaveBeenCalled();
});
