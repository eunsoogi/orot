import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';

/** Synthetic SQLite completion plus injected reader failure; no provider is called twice. */
test('refresh is bound to its private completed identity and fails closed on read errors', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const storage = createConversationArtifactStorage(connection.database);
    let sequence = 0;
    const retention = createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `identity-${++sequence}`,
      now: () => '2026-11-13T00:00:00.000Z',
    });
    const read = jest.spyOn(retention, 'readCommittedCompletion');
    const sessions = createConversationSessions({ retention });
    const sender = jest.fn(async (question, _history, signal, observer) => {
      await observer!.onRetentionCandidate!(
        {
          question,
          answer: 'Original protected answer',
          providerId: 'p',
          modelId: 'm',
          sources: [],
          citations: [],
        },
        signal!,
      );
      return {
        status: 'answer' as const,
        answer: 'Original protected answer',
        citations: [],
      };
    });
    const handle = sessions.sendOwnedPrompt(1, 'Synthetic question', sender);
    const result = await handle.completion;
    if (result.status !== 'completed')
      throw new Error('Expected synthetic completion');
    const original = { ...result.identity };
    // Runtime callers cannot redirect this method by mutating the exposed result object.
    Object.assign(result.identity, {
      messageId: 'other-artifact',
      requestId: 'other-request',
    });
    expect(await handle.readCurrentCompletion()).toBe(
      'Original protected answer',
    );
    expect(read).toHaveBeenLastCalledWith(original);
    read.mockRejectedValueOnce(new Error('Synthetic unavailable database'));
    expect(await handle.readCurrentCompletion()).toBeNull();
    expect(await handle.readCurrentCompletion()).toBe(
      'Original protected answer',
    );
    expect(sender).toHaveBeenCalledTimes(1);
    sessions.dispose();
  } finally {
    connection.close();
  }
});

// #3144: the completed answer was validated when it was saved and is shown
// as saved. An aggregate-only change keeps it; hiding the conversation still
// revokes it through the session visibility path.
test('aggregate-only deletion keeps the completed answer and hiding the conversation revokes it without replaying its request', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    let sequence = 0;
    const sessions = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => `refresh-${++sequence}`,
        now: () => '2026-11-13T00:00:00.000Z',
      }),
    });
    const sender = jest.fn(async (question, _history, signal, observer) => {
      await observer!.onRetentionCandidate!(
        {
          question,
          answer: 'Synthetic source-backed answer',
          providerId: 'p',
          modelId: 'm',
          sources: f.saved.sources,
          citations: [],
        },
        signal!,
      );
      return {
        status: 'answer' as const,
        answer: 'Synthetic source-backed answer',
        citations: [],
      };
    });
    const handle = sessions.sendOwnedPrompt(1, 'Synthetic request', sender);
    const result = await handle.completion;
    if (result.status !== 'completed')
      throw new Error('Expected synthetic completion');
    expect(await handle.readCurrentCompletion()).toBe(
      'Synthetic source-backed answer',
    );
    await f.repository.delete('health_observation', f.inside.id);
    expect(await handle.readCurrentCompletion()).toBe(
      'Synthetic source-backed answer',
    );
    await storage.hideSession(
      result.identity.sessionId,
      result.identity.sessionVersion,
    );
    expect(await handle.readCurrentCompletion()).toBeNull();
    expect(sender).toHaveBeenCalledTimes(1);
    sessions.dispose();
  } finally {
    f.close();
  }
});

// #3144: an answer read for a database owner that retires during the read is
// never handed back by the refresh.
test('refresh returns no answer when its database owner retires during the read', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const database = connection.database;
    let owned = true;
    let retireAfterRead = false;
    const storage = createConversationArtifactStorage(
      {
        ...database,
        execute: database.execute.bind(database),
        transaction: async operation => {
          const result = await database.transaction(operation);
          if (retireAfterRead) owned = false;
          return result;
        },
      },
      () => owned,
    );
    let sequence = 0;
    const sessions = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => `retired-${++sequence}`,
        now: () => '2026-11-13T00:00:00.000Z',
      }),
    });
    const sender = jest.fn(async (question, _history, signal, observer) => {
      await observer!.onRetentionCandidate!(
        {
          question,
          answer: 'Synthetic answer',
          providerId: 'p',
          modelId: 'm',
          sources: [],
          citations: [],
        },
        signal!,
      );
      return {
        status: 'answer' as const,
        answer: 'Synthetic answer',
        citations: [],
      };
    });
    const handle = sessions.sendOwnedPrompt(1, 'Synthetic question', sender);
    expect(await handle.completion).toMatchObject({ status: 'completed' });
    retireAfterRead = true;
    const refreshed = await handle.readCurrentCompletion();
    expect(owned).toBe(false);
    expect(refreshed).toBeNull();
    expect(sender).toHaveBeenCalledTimes(1);
    sessions.dispose();
  } finally {
    connection.close();
  }
});
