import { act, render, waitFor } from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { useContinuousConversationEntry } from '../useContinuousConversationEntry';

/** A Daily Summary reminder's own navigation decision briefly revokes
 * the root Conversation's action authority. For a conversation with no saved
 * rows (a new user), each such flicker used to rerun the model lookup, which
 * held the reminder as "history pending" and woke it again: an endless loop
 * that never ran the summary. Only actual recovery or route re-entry looks the
 * model up again. Synthetic storage only; no provider is contacted. */
async function emptyAttachedConversation(failFirst = false) {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);
  let calls = 0;
  const store = createConversationSessions({
    continuousSession: async signal => {
      calls += 1;
      if (failFirst && calls === 1)
        throw new Error('Synthetic transient model selection failure');
      return {
        ...(await storage.continuousSession(
          { providerId: 'synthetic', modelId: 'model' },
          'synthetic-empty-conversation',
          '2026-11-16T00:00:00.000Z',
          signal,
        )),
        model: { providerId: 'synthetic', modelId: 'model' },
      };
    },
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => 'synthetic-unused',
      now: () => '2026-11-16T00:00:00.000Z',
    }),
    restoreSession: async () => [],
  });
  const synchronize = jest.spyOn(store, 'synchronizeModel');
  function Entry({ current, owns }: { current: boolean; owns: boolean }) {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const session = snapshot.sessions.find(s => s.id === snapshot.activeId)!;
    useContinuousConversationEntry(
      store,
      undefined,
      session,
      undefined,
      current,
      owns,
    );
    return null;
  }
  const settle = () =>
    waitFor(() => {
      const snapshot = store.getSnapshot();
      const active = snapshot.sessions.find(s => s.id === snapshot.activeId)!;
      expect(active.modelSelectionPending).toBeFalsy();
    });
  return {
    store,
    synchronize,
    Entry,
    settle,
    close() {
      store.dispose();
      f.close();
    },
  };
}

test('a transient authority flicker on a settled empty conversation does not look the model up again', async () => {
  const f = await emptyAttachedConversation();
  try {
    const view = await render(<f.Entry current owns />);
    await waitFor(() => expect(f.synchronize).toHaveBeenCalledTimes(1));
    await f.settle();
    const id = f.store.getSnapshot().activeId;
    expect(f.store.toolSourceSessionId(id)).toBe(
      'synthetic-empty-conversation',
    );
    for (let i = 0; i < 3; i++) {
      await view.rerender(<f.Entry current={false} owns />);
      await view.rerender(<f.Entry current owns />);
    }
    await act(async () => {});
    expect(f.synchronize).toHaveBeenCalledTimes(1);
    const active = f.store
      .getSnapshot()
      .sessions.find(s => s.id === f.store.getSnapshot().activeId)!;
    expect(active.modelSelectionPending).toBeFalsy();
    expect(active.restoreFailed).toBeFalsy();
    expect(f.store.getSnapshot().activeId).toBe(id);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('route re-entry still reconciles the model for an empty conversation', async () => {
  const f = await emptyAttachedConversation();
  try {
    const view = await render(<f.Entry current owns />);
    await waitFor(() => expect(f.synchronize).toHaveBeenCalledTimes(1));
    await f.settle();
    // Losing presentation (leaving the route) is re-entry, not a flicker.
    await view.rerender(<f.Entry current={false} owns={false} />);
    await view.rerender(<f.Entry current owns />);
    await waitFor(() => expect(f.synchronize).toHaveBeenCalledTimes(2));
    await f.settle();
    await view.unmount();
  } finally {
    f.close();
  }
});

test('a failed model selection is still retried when authority returns', async () => {
  const f = await emptyAttachedConversation(true);
  try {
    const view = await render(<f.Entry current owns />);
    await waitFor(() => {
      const snapshot = f.store.getSnapshot();
      expect(
        snapshot.sessions.find(s => s.id === snapshot.activeId)!
          .modelSelectionFailed,
      ).toBe(true);
    });
    await view.rerender(<f.Entry current={false} owns />);
    await view.rerender(<f.Entry current owns />);
    await waitFor(() => expect(f.synchronize).toHaveBeenCalledTimes(2));
    await f.settle();
    const snapshot = f.store.getSnapshot();
    const active = snapshot.sessions.find(s => s.id === snapshot.activeId)!;
    expect(active.modelSelectionFailed).toBeFalsy();
    expect(f.store.toolSourceSessionId(active.id)).toBe(
      'synthetic-empty-conversation',
    );
    await view.unmount();
  } finally {
    f.close();
  }
});
