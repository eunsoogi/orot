import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationOperationJournal } from '../conversationOperationJournal';
const owner = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
  operationRunId: 'run',
};
const operation = {
  operationId: 'model:1',
  input: 'synthetic-private-payload',
  evidenceReferences: [],
};

test('ready CAS has one claimant, pending never replays, confirmed result is reusable for exact input', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const a = await createConversationOperationJournal(
      f.connection.database,
      owner,
      () => true,
    );
    const b = await createConversationOperationJournal(
      f.connection.database,
      owner,
      () => true,
    );
    expect(await a.loadOrCreate(operation)).toEqual({
      status: 'ready',
      revision: 0,
    });
    const claim = await a.begin({ ...operation, revision: 0 });
    expect(claim.status).toBe('claimed');
    expect(await b.begin({ ...operation, revision: 0 })).toEqual({
      status: 'blocked',
    });
    expect(await b.loadOrCreate(operation)).toEqual({ status: 'pending' });
    if (claim.status !== 'claimed') throw new Error('Expected claim');
    expect(
      await a.complete({ ...operation, claim: 'wrong', result: 'answer' }),
    ).toBe(false);
    expect(
      await a.complete({ ...operation, claim: claim.claim, result: 'answer' }),
    ).toBe(true);
    expect(await b.loadOrCreate(operation)).toEqual({
      status: 'completed',
      result: 'answer',
    });
    expect(await b.loadOrCreate({ ...operation, input: 'different' })).toEqual({
      status: 'invalidated',
    });
    expect(await a.loadOrCreate(operation)).toEqual({ status: 'invalidated' });
  } finally {
    f.connection.close();
  }
});
test('Stop removes private operations and prevents late completion', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const journal = await createConversationOperationJournal(
      f.connection.database,
      owner,
      () => true,
    );
    await journal.loadOrCreate(operation);
    const claim = await journal.begin({ ...operation, revision: 0 });
    await f.requests.interruptRequest(
      'request',
      'session',
      0,
      'interrupted',
      'user-stopped',
    );
    if (claim.status !== 'claimed') throw new Error('Expected claim');
    expect(
      await journal.complete({
        ...operation,
        claim: claim.claim,
        result: 'late',
      }),
    ).toBe(false);
    expect(
      (
        await f.connection.database.execute(
          'SELECT * FROM conversation_operation_journal',
        )
      ).rows,
    ).toEqual([]);
  } finally {
    f.connection.close();
  }
});
test('records saved, changed or deleted meanwhile keep ready, sent and answered work', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const { database } = f.connection;
    const journal = await createConversationOperationJournal(
      database,
      owner,
      () => true,
    );
    const answered = operation;
    const sent = { ...operation, operationId: 'model:2' };
    const ready = { ...operation, operationId: 'model:3' };
    for (const work of [answered, sent, ready])
      await journal.loadOrCreate(work);
    const claims = [
      await journal.begin({ ...answered, revision: 0 }),
      await journal.begin({ ...sent, revision: 0 }),
    ];
    if (claims[0]!.status !== 'claimed' || claims[1]!.status !== 'claimed')
      throw new Error('Expected claims');
    await journal.complete({
      ...answered,
      claim: claims[0]!.claim,
      result: 'answer',
    });
    for (const statement of [
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('synthetic-source', '2026-11-14T00:00:00Z', '{}')",
      `UPDATE source_records SET payload_json = '{"changed":true}' WHERE id = 'synthetic-source'`,
      "DELETE FROM source_records WHERE id = 'synthetic-source'",
    ])
      await database.execute(statement);
    expect(await journal.loadOrCreate(answered)).toEqual({
      status: 'completed',
      result: 'answer',
    });
    expect(await journal.loadOrCreate(ready)).toEqual({
      status: 'ready',
      revision: 0,
    });
    expect(await journal.loadOrCreate(sent)).toEqual({ status: 'pending' });
    expect(
      await journal.complete({
        ...sent,
        claim: claims[1]!.claim,
        result: 'late answer',
      }),
    ).toBe(true);
  } finally {
    f.connection.close();
  }
});

test('a later tool creating new source rows does not replay an already completed partition', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const journal = await createConversationOperationJournal(
      f.connection.database,
      owner,
      () => true,
    );
    await journal.loadOrCreate(operation);
    const claim = await journal.begin({ ...operation, revision: 0 });
    if (claim.status !== 'claimed') throw new Error('Expected claim');
    await journal.complete({
      ...operation,
      claim: claim.claim,
      result: 'first-partition',
    });
    await f.connection.database.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('tool-created-source', '2026-11-14T00:00:00Z', '{}')",
    );
    expect(await journal.loadOrCreate(operation)).toEqual({
      status: 'completed',
      result: 'first-partition',
    });
    const next = {
      ...operation,
      operationId: 'model:2',
      input: 'next-partition',
    };
    expect(await journal.loadOrCreate(next)).toEqual({
      status: 'ready',
      revision: 0,
    });
    expect((await journal.begin({ ...next, revision: 0 })).status).toBe(
      'claimed',
    );
  } finally {
    f.connection.close();
  }
});
