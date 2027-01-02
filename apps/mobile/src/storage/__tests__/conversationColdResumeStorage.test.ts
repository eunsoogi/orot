import { conversationWorkflowContinuationFixture as fixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationColdResumeStorage } from '../conversationColdResumeStorage';
import type { ConversationColdResumeDescriptor } from '../conversationColdResumeDescriptor';
import {
  continuationInput,
  continuationManifest,
} from '../conversationWorkflowContinuationIdentity';
import { createConversationWorkflowResumeStorage } from '../conversationWorkflowResumeStorage';

const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};
async function saved(extraReconstruction: Record<string, string> = {}) {
  const f = await fixture();
  const store = createConversationColdResumeStorage(f.connection.database);
  const manifest = continuationManifest(
    identity,
    f.persisted.threadId,
    f.options,
  );
  const descriptor: ConversationColdResumeDescriptor = {
    version: 1,
    manifest,
    checkpointId: f.checkpoint.id,
    attempt: 0,
    request: f.options.request,
    submittedInput: null,
    exactInput: continuationInput(f.options),
    reconstruction: {
      taskVersion: 'synthetic-v1',
      batches: [],
      aliases: [],
      ...extraReconstruction,
    },
  };
  await createConversationWorkflowResumeStorage(
    f.connection.database,
    async () => {},
    async () => true,
  ).saveBoundary(
    manifest,
    {
      checkpointId: f.checkpoint.id,
      phase: 'task_response',
      pendingOperation: false,
      terminal: false,
    },
    0,
  );
  await store.save(descriptor);
  await f.requests.interruptRequest(
    'request',
    'session',
    0,
    'interrupted',
    'expired',
  );
  return { ...f, store, descriptor };
}

test('a new store opens exact protected data and only one fresh validator can claim the original turn', async () => {
  const f = await saved();
  try {
    const first = createConversationColdResumeStorage(f.connection.database);
    const second = createConversationColdResumeStorage(f.connection.database);
    expect(await first.open(identity)).toEqual(f.descriptor);
    const validate = jest.fn(async () => true);
    const results = await Promise.allSettled([
      first.claim(f.descriptor, new AbortController().signal, validate),
      second.claim(f.descriptor, new AbortController().signal, validate),
    ]);
    expect(
      results.filter(result => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await second.open(identity)).toBeUndefined();
    expect(
      (
        await f.connection.database.execute(
          'SELECT id, status FROM conversation_requests',
        )
      ).rows,
    ).toEqual([expect.objectContaining({ id: 'request', status: 'active' })]);
  } finally {
    f.connection.close();
  }
});

test.each(['stop', 'delete', 'input', 'checkpoint', 'pending'] as const)(
  '%s changes during reconstruction prevent activation or replay',
  async change => {
    const f = await saved();
    try {
      await expect(
        f.store.claim(f.descriptor, new AbortController().signal, async () => {
          const db = f.connection.database;
          if (change === 'stop')
            await f.requests.interruptRequest(
              'request',
              'session',
              0,
              'interrupted',
              'user-stopped',
            );
          if (change === 'delete') await f.requests.deleteSession('session');
          if (change === 'input')
            await db.execute(
              "UPDATE conversation_requests SET question = 'changed'",
            );
          if (change === 'checkpoint')
            await db.execute(
              "UPDATE langgraph_checkpoints SET checkpoint = X'00'",
            );
          if (change === 'pending')
            await db.execute(`INSERT INTO conversation_operation_journal
          (request_id, run_id, operation_id, status, revision) VALUES ('request','run','uncertain','pending',1)`);
          return true;
        }),
      ).rejects.toThrow();
      expect(await f.store.open(identity)).toBeUndefined();
    } finally {
      f.connection.close();
    }
  },
);

test('cancelled validation, changed descriptor and unsupported reconstruction do not claim', async () => {
  const f = await saved();
  try {
    const controller = new AbortController();
    await expect(
      f.store.claim(f.descriptor, controller.signal, async () => {
        controller.abort();
        return true;
      }),
    ).rejects.toThrow();
    await expect(
      f.store.claim(
        { ...f.descriptor, exactInput: 'changed' },
        new AbortController().signal,
        async () => true,
      ),
    ).rejects.toThrow();
    await expect(
      f.store.claim(
        f.descriptor,
        new AbortController().signal,
        async () => false,
      ),
    ).rejects.toThrow();
    expect(await f.store.open(identity)).toEqual(f.descriptor);
  } finally {
    f.connection.close();
  }
});

test.each(['checkpoint', 'pending writes'])(
  'same-attempt save cannot adopt changed %s',
  async kind => {
    const f = await saved();
    try {
      await f.connection.database.execute(
        "UPDATE conversation_requests SET status = 'active'",
      );
      await f.store.save(f.descriptor);
      if (kind === 'checkpoint')
        await f.connection.database.execute(
          "UPDATE langgraph_checkpoints SET checkpoint = X'00'",
        );
      else
        await f.connection.database.execute(
          `INSERT INTO langgraph_checkpoint_writes
      (thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, type, value)
      VALUES (?, '', '0001', 'late-write', 0, 'synthetic', 'json', X'00')`,
          [f.persisted.threadId],
        );
      await expect(f.store.save(f.descriptor)).rejects.toThrow('immutable');
    } finally {
      f.connection.close();
    }
  },
);

test('restores a large protected reconstruction without dropping its payload', async () => {
  const f = await saved({ retainedEvidence: 'x'.repeat(2_100_000) });
  try {
    expect(
      await createConversationColdResumeStorage(f.connection.database).open(
        identity,
      ),
    ).toEqual(f.descriptor);
    expect(f.descriptor.reconstruction.retainedEvidence).toHaveLength(
      2_100_000,
    );
  } finally {
    f.connection.close();
  }
});

test('an answer that waits in a database of an earlier build can still continue after a record changes', async () => {
  const f = await saved();
  const db = f.connection.database;
  try {
    // The earlier build counted every record change and dropped waiting work.
    await db.execute(`CREATE TABLE conversation_journal_epoch
      (id INTEGER PRIMARY KEY, value INTEGER NOT NULL)`);
    await db.execute('INSERT INTO conversation_journal_epoch VALUES (1, 0)');
    await db.execute(
      'ALTER TABLE conversation_cold_resumes ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0',
    );
    await db.execute(`CREATE TRIGGER cold_resume_epoch_changed
      AFTER UPDATE OF value ON conversation_journal_epoch BEGIN
      DELETE FROM conversation_cold_resumes; END`);
    await db.execute(`CREATE TRIGGER journal_source_conversation_artifact_sessions_UPDATE
      AFTER UPDATE ON conversation_artifact_sessions BEGIN
      UPDATE conversation_journal_epoch SET value = value + 1 WHERE id = 1; END`);

    const updated = createConversationColdResumeStorage(db);
    expect(await updated.open(identity)).toEqual(f.descriptor);
    await db.execute(
      'UPDATE conversation_artifact_sessions SET hidden = hidden',
    );
    expect(await updated.open(identity)).toEqual(f.descriptor);
    await updated.claim(
      f.descriptor,
      new AbortController().signal,
      async () => true,
    );
    expect(
      (await db.execute('SELECT status FROM conversation_requests')).rows,
    ).toEqual([{ status: 'active' }]);
  } finally {
    f.connection.close();
  }
});
