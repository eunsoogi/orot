import { pendingConversationRequest } from '../testSupport/conversationArtifactInputs';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { ConversationRequestAdmission } from '../conversationRequestAdmission';

async function withRequest(
  exercise: (f: {
    store: ReturnType<typeof createConversationArtifactStorage>;
    request: ReturnType<typeof pendingConversationRequest>;
    receipt: ConversationRequestAdmission;
    rows: () => Promise<readonly Record<string, unknown>[]>;
    retireOwner: () => void;
    replaceCreatedAt: () => Promise<unknown>;
  }) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    let owns = true;
    const store = createConversationArtifactStorage(database, () => owns);
    await store.createSession('session', await store.currentGeneration());
    const request = pendingConversationRequest();
    let receipt: ConversationRequestAdmission | undefined;
    await store.startRequest({
      ...request,
      onCommittedAdmission: value => {
        receipt = value;
      },
    });
    if (!receipt) throw new Error('Actual committed request receipt missing.');
    const rows = async () =>
      (
        await database.execute(
          'SELECT * FROM conversation_requests WHERE id=?',
          [request.id],
        )
      ).rows;
    await exercise({
      store,
      request,
      receipt,
      rows,
      retireOwner: () => {
        owns = false;
      },
      replaceCreatedAt: () =>
        database.execute(
          'UPDATE conversation_requests SET created_at=? WHERE id=?',
          ['2026-01-02T00:00:00.000Z', request.id],
        ),
    });
  });
}

test.each(['active', 'interrupted'] as const)(
  'exact ordinary %s checkpoint retires once and rejects a late completion',
  async status => {
    await withRequest(async ({ store, request, receipt, rows }) => {
      if (status === 'interrupted')
        await store.interruptRequest(
          request.id,
          request.sessionId,
          0,
          'interrupted',
        );
      expect(await store.retireReturnedTypedRequest(receipt)).toBe(true);
      const cancelled = await rows();
      expect(cancelled).toEqual([
        expect.objectContaining({
          question: '',
          status: 'cancelled',
          input_json: null,
          reviewed_opening_json: null,
        }),
      ]);
      expect(await store.retireReturnedTypedRequest(receipt)).toBe(true);
      expect(await rows()).toEqual(cancelled);
      await expect(
        store.append({
          id: request.id,
          sessionId: request.sessionId,
          question: request.question,
          createdAt: request.createdAt,
          providerId: 'provider',
          modelId: 'model',
          status: 'complete',
          answer: 'Synthetic late answer',
          sources: [],
        }),
      ).rejects.toThrow();
      expect(await store.listCompletionIdentities()).toEqual([]);
    });
  },
);

test('exact completed checkpoint remains unchanged even if the original receipt exists', async () => {
  await withRequest(async ({ store, request, receipt, rows }) => {
    await store.append({
      id: request.id,
      sessionId: request.sessionId,
      question: request.question,
      createdAt: request.createdAt,
      providerId: 'provider',
      modelId: 'model',
      status: 'complete',
      answer: 'Synthetic completed answer',
      sources: [],
    });
    const before = await rows();
    expect(before).toEqual([
      expect.objectContaining({
        status: 'completed',
        question: request.question,
      }),
    ]);
    expect(await store.retireReturnedTypedRequest(receipt)).toBe(false);
    expect(await rows()).toEqual(before);
    expect(await store.listCompletionIdentities()).toHaveLength(1);
  });
});

test('retired database owner cannot consume the exact old checkpoint', async () => {
  await withRequest(async ({ store, receipt, rows, retireOwner }) => {
    const before = await rows();
    retireOwner();
    expect(await store.retireReturnedTypedRequest(receipt)).toBe(false);
    expect(await rows()).toEqual(before);
  });
});

test('a synthetically contradictory created-at identity cannot consume the same raw ID', async () => {
  await withRequest(async ({ store, receipt, rows, replaceCreatedAt }) => {
    await replaceCreatedAt();
    const before = await rows();
    expect(before).toEqual([
      expect.objectContaining({ created_at: '2026-01-02T00:00:00.000Z' }),
    ]);
    expect(await store.retireReturnedTypedRequest(receipt)).toBe(false);
    expect(await rows()).toEqual(before);
  });
});
