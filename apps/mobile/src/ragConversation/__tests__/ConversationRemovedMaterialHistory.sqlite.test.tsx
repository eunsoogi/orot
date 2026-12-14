import { act, render, waitFor } from '@testing-library/react-native';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { subscribeLocalSourceDeletion } from '../../storage/localDataClearEvents';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { createConversationSessions } from '../conversationSessions';
import { conversationHistoryPayload } from '../conversationHistoryPayload';
import {
  fixture,
  Transcript,
  at,
  sessionId,
} from '../testSupport/savedHistoryDisplayFixture';

test('deleting a saved result preserves only its authored question in mounted History', async () => {
  const f = await fixture(1);
  const id = 'target';
  const question = 'Synthetic exact authored question';
  const answer = 'Synthetic generated material';
  const createdAt = at(1);
  await f.storage.startRequest({
    id,
    question,
    createdAt,
    sessionId,
    sessionVersion: 0,
  });
  await f.storage.append({
    id,
    question,
    answer,
    createdAt,
    sessionId,
    status: 'complete',
    providerId: 'synthetic',
    modelId: 'synthetic',
    sources: [],
    citations: [],
    entryIntent: 'possibilities',
  });
  const row = (await listGeneratedReports(f.f.database)).find(
    item => item.id === id,
  )!;
  const remove = await protectedConversationCatalogRemoval(
    f.f.database,
    db => db === f.f.database,
  )(row, new AbortController().signal, () => true);
  const store = createConversationSessions({
    retention: f.retention,
    restoreSession: f.strict,
    restoreSessionPage: f.strict,
    readSavedHistoryDisplay: f.reader,
  });
  const unsubscribe = subscribeLocalSourceDeletion((...event) =>
    store.refreshAfterSourceDeletionOwned(event),
  );
  const ui = await render(<Transcript store={store} />);
  try {
    let mounted = 0;
    await act(async () => {
      mounted = await store.attachExisting(sessionId, 0, at(0));
    });
    expect(ui.getByText(answer)).toBeTruthy();
    await act(async () => {
      expect(await remove?.()).toBe(true);
    });
    await waitFor(() => {
      expect(ui.getByText(question)).toBeTruthy();
      expect(ui.queryByText(answer)).toBeNull();
    });
    expect(ui.getByText(question)).toBeTruthy();
    expect(ui.queryByText(answer)).toBeNull();
    expect(ui.queryByRole('button', { name: /다시 시도|이어가기/ })).toBeNull();
    expect(ui.getByText('Synthetic saved answer 0')).toBeTruthy();
    const state = store
      .getSnapshot()
      .sessions.find(item => item.id === mounted)!;
    expect(state.savedHistoryDisplay?.at(-1)?.row).toEqual({
      kind: 'authored',
      id,
      question,
      createdAt,
    });
    expect(conversationHistoryPayload(state.messages, 'next')).toEqual([]);
    expect(f.strict).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    await ui.unmount();
    store.dispose();
    f.f.close();
  }
}, 20000);
