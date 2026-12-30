import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationOperationJournal } from '../conversationOperationJournal';
import type { SqlExecutor } from '@orot/storage';

const owner = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
  operationRunId: 'run',
};
const identity = {
  operationId: 'model:1',
  input: 'private synthetic input',
  evidenceReferences: [],
};

// The actual protected SQLite journal erases its rows on source removal. The scope receipt's
// native event semantics are tested separately; here the injected original receipt distinguishes
// proof acceptance from rejection and checks exact executor use.
async function fixture(hasReceipt: boolean | 'unknown' = true) {
  const f = await conversationWorkflowContinuationFixture();
  const db = f.connection.database;
  let current = true;
  let steeringCurrent = true;
  const capture = jest.fn(async () => {
    if (hasReceipt === 'unknown') throw new Error('Native receipt unavailable');
    return hasReceipt
      ? {
          current: jest.fn(async (tx: SqlExecutor) => {
            expect(tx).not.toBe(db);
            return current;
          }),
        }
      : undefined;
  });
  const journal = await createConversationOperationJournal(
    db,
    owner,
    async () => true,
    { capture },
    { current: async () => steeringCurrent, dispose: async () => {} },
  );
  const deleteOutside = async () => {
    await db.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('outside', '2026-11-14T00:00:00Z', '{}')",
    );
    await db.execute("DELETE FROM source_records WHERE id = 'outside'");
  };
  const begin = async (operation = identity) => {
    expect(await journal.loadOrCreate(operation)).toEqual({
      status: 'ready',
      revision: 0,
    });
    const claim = await journal.begin({ ...operation, revision: 0 });
    if (claim.status !== 'claimed') throw new Error('Original claim missing');
    return {
      ...operation,
      claim: claim.claim,
      result: 'private synthetic result',
    };
  };
  return {
    ...f,
    db,
    journal,
    capture,
    deleteOutside,
    begin,
    deny() {
      current = false;
    },
    eraseSteering() {
      steeringCurrent = false;
    },
  };
}

test('unchanged scoped operation remains durable and exactly replayable', async () => {
  const f = await fixture();
  try {
    const completion = await f.begin();
    expect(await f.journal.settle!(completion)).toBe('durable');
    expect(await f.journal.refreshRecovery!()).toBe(true);
    expect(await f.journal.loadRecordedInput!(identity.operationId)).toEqual(
      identity,
    );
    expect(await f.journal.loadOrCreate(identity)).toEqual({
      status: 'completed',
      result: completion.result,
    });
  } finally {
    f.connection.close();
  }
});

test('erased durable claim settles only in original running graph, once, never restores prefix', async () => {
  const f = await fixture();
  try {
    const completion = await f.begin();
    await f.deleteOutside();
    expect(await f.journal.refreshRecovery!()).toBe(false);
    expect(
      await f.journal.settle!({ ...completion, claim: 'foreign claim' }),
    ).toBe('denied');
    expect(await f.journal.settle!(completion)).toBe('live-only');
    expect(await f.journal.settle!(completion)).toBe('denied');
    expect(await f.journal.loadPrepared!(identity.operationId)).toBeUndefined();
    expect(
      await f.journal.loadRecordedInput!(identity.operationId),
    ).toBeUndefined();
    expect(await f.journal.loadOrCreate(identity)).toEqual({
      status: 'invalidated',
    });
    const restored = await createConversationOperationJournal(
      f.db,
      owner,
      async () => true,
    );
    expect(await restored.loadOrCreate(identity)).toEqual({
      status: 'invalidated',
    });
    expect(await restored.complete(completion)).toBe(false);
    const next = await f.begin({ ...identity, operationId: 'model:2' });
    expect(await f.journal.settle!(next)).toBe('live-only');
    expect(await f.journal.steering).toBeUndefined();
    expect(
      (
        await f.db.execute(
          'SELECT status, input, refs, result, claim FROM conversation_operation_journal',
        )
      ).rows,
    ).toEqual([
      {
        status: 'invalidated',
        input: null,
        refs: null,
        result: null,
        claim: null,
      },
    ]);
  } finally {
    f.connection.close();
  }
});

test('scope refusal and actual request retirement cannot settle erased intent', async () => {
  const f = await fixture();
  try {
    const completion = await f.begin();
    await f.deleteOutside();
    f.deny();
    expect(await f.journal.settle!(completion)).toBe('denied');
    expect(await f.journal.settle!(completion)).toBe('denied');
  } finally {
    f.connection.close();
  }
  const other = await fixture();
  try {
    const completion = await other.begin();
    await other.deleteOutside();
    await other.requests.interruptRequest(
      'request',
      'session',
      0,
      'interrupted',
      'user-stopped',
    );
    expect(await other.journal.settle!(completion)).toBe('denied');
  } finally {
    other.connection.close();
  }
});

test('an erased accepted steering instruction cannot become an unmodified live request', async () => {
  const f = await fixture();
  try {
    const steering = f.journal.steering!;
    expect(
      await steering.enqueue('instruction', 'Synthetic queued instruction'),
    ).toBe(true);
    await f.deleteOutside();
    f.eraseSteering();
    expect(
      await steering.bind('model:1', {
        messages: [{ role: 'user', content: 'original' }],
      }),
    ).toBeUndefined();
    expect(await f.journal.refreshRecovery!()).toBe(false);
    expect(await f.journal.loadOrCreate(identity)).toEqual({
      status: 'invalidated',
    });
    expect(await f.journal.begin({ ...identity, revision: 0 })).toEqual({
      status: 'blocked',
    });
  } finally {
    f.connection.close();
  }
});

test.each([false, 'unknown'] as const)(
  'first zero-read model has the ordinary durable journal without a native scope receipt (%s)',
  async receipt => {
    const f = await fixture(receipt);
    try {
      const completion = await f.begin();
      expect(f.capture).toHaveBeenCalled();
      expect(await f.journal.settle!(completion)).toBe('durable');
      expect(await f.journal.loadOrCreate(identity)).toEqual({
        status: 'completed',
        result: completion.result,
      });
    } finally {
      f.connection.close();
    }
  },
);

test.each([false, 'unknown'] as const)(
  'an empty or unknown original source receipt cannot settle a claim after actual epoch drift (%s)',
  async receipt => {
    const f = await fixture(receipt);
    try {
      const completion = await f.begin();
      await f.deleteOutside();
      expect(await f.journal.settle!(completion)).toBe('denied');
      expect(await f.journal.refreshRecovery!()).toBe(false);
      expect(
        await f.journal.loadOrCreate({ ...identity, operationId: 'model:2' }),
      ).toEqual({ status: 'invalidated' });
      expect(
        (
          await f.db.execute(
            'SELECT status, input, refs, result, claim FROM conversation_operation_journal',
          )
        ).rows,
      ).toEqual([
        {
          status: 'invalidated',
          input: null,
          refs: null,
          result: null,
          claim: null,
        },
      ]);
    } finally {
      f.connection.close();
    }
  },
);
