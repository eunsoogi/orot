import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationOperationJournal } from '../conversationOperationJournal';

const owner = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
  operationRunId: 'run',
};
const operation = {
  operationId: 'tool-1:search',
  input: 'synthetic dispatch identity',
  evidenceReferences: [],
};

test('only the exact pending claim closes without saving a result or reopening dispatch after restart', async () => {
  const f = await conversationWorkflowContinuationFixture();
  const database = f.connection.database;
  try {
    const journal = await createConversationOperationJournal(
      database,
      owner,
      async () => true,
    );
    expect(await journal.loadOrCreate(operation)).toEqual({
      status: 'ready',
      revision: 0,
    });
    expect(
      await journal.closeUnknownExternal!(
        { ...operation, claim: 'wrong' },
        () => true,
      ),
    ).toBe(false);
    const claim = await journal.begin({ ...operation, revision: 0 });
    if (claim.status !== 'claimed') throw new Error('Expected actual claim');
    const identity = { ...operation, claim: claim.claim };
    expect(
      await journal.closeUnknownExternal!(
        { ...identity, claim: 'wrong' },
        () => true,
      ),
    ).toBe(false);
    expect(await journal.closeUnknownExternal!(identity, () => true)).toBe(
      true,
    );
    expect(await journal.closeUnknownExternal!(identity, () => true)).toBe(
      false,
    );
    expect(await journal.complete({ ...identity, result: 'late result' })).toBe(
      false,
    );
    const restored = await createConversationOperationJournal(
      database,
      owner,
      async () => true,
    );
    expect(await restored.loadOrCreate(operation)).toEqual({
      status: 'closed_unknown',
    });
    expect(await restored.begin({ ...operation, revision: 0 })).toEqual({
      status: 'blocked',
    });
    expect(await restored.loadPrepared!(operation.operationId)).toBeUndefined();
    expect(
      await restored.loadRecordedInput!(operation.operationId),
    ).toBeUndefined();
    expect(
      (
        await database.execute(
          'SELECT status, result FROM conversation_operation_journal WHERE operation_id=?',
          [operation.operationId],
        )
      ).rows,
    ).toEqual([{ status: 'closed_unknown', result: null }]);
  } finally {
    f.connection.close();
  }
});

test('a still pending dispatch after restart remains pending and cannot be taken over', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const database = f.connection.database;
    const journal = await createConversationOperationJournal(
      database,
      owner,
      async () => true,
    );
    await journal.loadOrCreate(operation);
    expect(await journal.begin({ ...operation, revision: 0 })).toMatchObject({
      status: 'claimed',
    });
    const restarted = await createConversationOperationJournal(
      database,
      owner,
      async () => true,
    );
    expect(await restarted.loadOrCreate(operation)).toEqual({
      status: 'pending',
    });
    expect(await restarted.begin({ ...operation, revision: 1 })).toEqual({
      status: 'blocked',
    });
    expect(
      await restarted.loadPrepared!(operation.operationId),
    ).toBeUndefined();
  } finally {
    f.connection.close();
  }
});
