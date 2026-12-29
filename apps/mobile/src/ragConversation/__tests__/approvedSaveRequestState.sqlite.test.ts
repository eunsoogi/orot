import '../../../test-support/mocks/localStorage';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { departingApp } from '../testSupport/departingApp';

const at = '2026-11-26T00:00:00.000Z';
const model = { providerId: APPLE_PROVIDER_ID, modelId: 'synthetic' };

/** One request whose approved entry was stored before its reply existed. */
async function requestAfterCommittedSave(stop: boolean) {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    undefined,
    openSqliteTestDatabase,
  );
  const storage = createConversationArtifactStorage(f.database);
  const lease = await storage.continuousSession(
    model,
    'synthetic-session',
    at,
    new AbortController().signal,
  );
  const sessions = createConversationSessions({
    continuousSession: async () => ({ ...lease, model }),
    execution: departingApp().execution,
    captureTemplateSelection: () => ({
      current: () => true,
      sameChoice: () => true,
      recheckOwner: async () => true,
    }),
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => 'synthetic-turn',
      now: () => at,
    }),
    restoreSession: async () => [],
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
  });
  try {
    sessions.setRootConversationVisible(true);
    await sessions.synchronizeModel();
    const id = sessions.getSnapshot().activeId;
    sessions.setDraft(id, 'Synthetic question');
    await sessions.send(id, async (_question, _history, _signal, observer) => {
      const save = observer!.onApprovedSave!()!;
      save.markCommitted?.();
      if (stop) sessions.cancel(id);
      save.finish?.();
      return stop
        ? { status: 'answer', answer: 'Synthetic saved text', citations: [] }
        : { status: 'failure', kind: 'unavailable' };
    });
    const session = sessions.getSnapshot().sessions.find(s => s.id === id)!;
    const { rows } = await f.database.execute(
      'SELECT status FROM conversation_requests',
    );
    return { session, rows };
  } finally {
    sessions.dispose();
    f.close();
  }
}

test('a stored entry does not count as the stored reply when the reply fails', async () => {
  const { session, rows } = await requestAfterCommittedSave(false);
  expect(rows).toEqual([{ status: 'interrupted' }]);
  expect(session.busy).toBe(false);
  expect(session.error).toBeTruthy();
});

test('a stop after the entry was stored still shows what was saved', async () => {
  const { session } = await requestAfterCommittedSave(true);
  expect(session.busy).toBe(false);
  expect(session.messages.at(-1)?.content).toBe('Synthetic saved text');
});
