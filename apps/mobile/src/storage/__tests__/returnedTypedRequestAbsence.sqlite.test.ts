import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { pendingConversationRequest } from '../testSupport/conversationArtifactInputs';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

async function fixture(
  action: (f: {
    store: ReturnType<typeof createConversationArtifactStorage>;
    database: Parameters<typeof createConversationArtifactStorage>[0];
    request: ReturnType<typeof pendingConversationRequest>;
    rows: () => Promise<unknown>;
    retireOwner: () => void;
    prove: () => Promise<boolean>;
  }) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    let current = true;
    const store = createConversationArtifactStorage(database, () => current);
    const request = pendingConversationRequest();
    await store.createSession(
      request.sessionId,
      await store.currentGeneration(),
    );
    const rows = async () => ({
      identity: (
        await database.execute(
          'SELECT * FROM conversation_request_identities WHERE id=?',
          [request.id],
        )
      ).rows,
      request: (
        await database.execute(
          'SELECT * FROM conversation_requests WHERE id=?',
          [request.id],
        )
      ).rows,
    });
    const prove = () =>
      store.proveReturnedTypedRequestAbsent(
        request.id,
        request.sessionId,
        request.sessionVersion,
      );
    await action({
      store,
      database,
      request,
      rows,
      retireOwner: () => {
        current = false;
      },
      prove,
    });
  });
}

test('actual empty original identity and row are positively absent on the same active session', async () => {
  await fixture(async ({ prove, rows }) => {
    const before = await rows();
    expect(before).toEqual({ identity: [], request: [] });
    expect(await prove()).toBe(true);
    expect(await rows()).toEqual(before);
  });
});

test('actual committed row without any caller receipt cannot be proved absent', async () => {
  await fixture(async ({ store, request, prove, rows }) => {
    await store.startRequest(request);
    const before = await rows();
    expect(before).toEqual({
      identity: [{ id: request.id }],
      request: [
        expect.objectContaining({
          id: request.id,
          question: request.question,
          status: 'active',
        }),
      ],
    });
    expect(await prove()).toBe(false);
    expect(await rows()).toEqual(before);
  });
});

test('the durable identity alone still denies absence after a synthetic raw-row removal', async () => {
  await fixture(async ({ store, request, database, prove, rows }) => {
    await store.startRequest(request);
    await database.execute('DELETE FROM conversation_requests WHERE id=?', [
      request.id,
    ]);
    const before = await rows();
    expect(before).toEqual({ identity: [{ id: request.id }], request: [] });
    expect(await prove()).toBe(false);
    expect(await rows()).toEqual(before);
  });
});

test('retiring the exact session or replacing database ownership denies otherwise empty proof', async () => {
  await fixture(async ({ store, request, prove, rows }) => {
    await store.deleteSession(request.sessionId);
    expect(await prove()).toBe(false);
    expect(await rows()).toEqual({ identity: [], request: [] });
  });
  await fixture(async ({ database, retireOwner, prove, rows }) => {
    const transaction = database.transaction.bind(database);
    const spy = jest
      .spyOn(database, 'transaction')
      .mockImplementationOnce(operation =>
        transaction(async tx => {
          await operation(tx);
          retireOwner();
        }),
      );
    try {
      expect(await prove()).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(await rows()).toEqual({ identity: [], request: [] });
  });
});

test('an unavailable protected read is not returned as positive absence', async () => {
  await fixture(async ({ database, prove, rows }) => {
    const spy = jest
      .spyOn(database, 'transaction')
      .mockRejectedValueOnce(new Error('Synthetic protected read unavailable'));
    try {
      await expect(prove()).rejects.toThrow(
        'Synthetic protected read unavailable',
      );
    } finally {
      spy.mockRestore();
    }
    expect(await rows()).toEqual({ identity: [], request: [] });
  });
});
