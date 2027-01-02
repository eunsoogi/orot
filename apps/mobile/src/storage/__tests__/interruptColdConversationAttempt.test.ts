import { conversationWorkflowContinuationFixture as fixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { interruptColdConversationAttempt } from '../interruptColdConversationAttempt';
import { continuationManifest } from '../conversationWorkflowContinuationIdentity';
import { createConversationColdResumeStorage } from '../conversationColdResumeStorage';
import { installFirstWriteSchema } from '../firstWriteSchema';

/** Real SQLite verifies cleanup cannot retire a later owner, Stop, or committed answer. */
test.each(['owned', 'newer', 'completed', 'stopped'])(
  'failed cold attempt cleanup is CAS-scoped: %s',
  async mode => {
    const f = await fixture();
    try {
      await f.persisted.paused(f.state);
      await f.persisted.claim(new AbortController().signal);
      const manifest = continuationManifest(
        { requestId: 'request', sessionId: 'session', sessionVersion: 0 },
        f.persisted.threadId,
        f.options,
      );
      await createConversationColdResumeStorage(f.connection.database).open({
        requestId: 'request',
        sessionId: 'session',
        sessionVersion: 0,
      });
      await f.connection.database.execute(
        'INSERT INTO conversation_cold_resumes VALUES (?, ?, ?)',
        ['request', '{}', 'synthetic'],
      );
      if (mode === 'newer')
        await f.connection.database.execute(
          'UPDATE conversation_workflow_resumes SET attempt = 2',
        );
      if (mode === 'completed')
        await f.connection.database.execute(
          "UPDATE conversation_requests SET status = 'completed'",
        );
      if (mode === 'stopped')
        await f.requests.interruptRequest(
          'request',
          'session',
          0,
          'interrupted',
          'user-stopped',
        );
      await interruptColdConversationAttempt(
        f.connection.database,
        manifest,
        1,
      );
      const request = (
        await f.connection.database.execute(
          'SELECT status, interruption_reason FROM conversation_requests',
        )
      ).rows[0];
      expect(request?.status).toBe(
        mode === 'completed'
          ? 'completed'
          : mode === 'newer'
            ? 'active'
            : 'interrupted',
      );
      if (mode === 'owned') {
        expect(request?.interruption_reason).toBe('process-interrupted');
        expect(
          (
            await f.connection.database.execute(
              'SELECT claimed FROM conversation_workflow_resumes',
            )
          ).rows,
        ).toEqual([{ claimed: 1 }]);
        expect(
          (
            await f.connection.database.execute(
              'SELECT * FROM conversation_cold_resumes',
            )
          ).rows,
        ).toEqual([]);
      }
      if (mode === 'stopped')
        expect(request?.interruption_reason).toBe('user-stopped');
      if (mode === 'newer')
        expect(
          (
            await f.connection.database.execute(
              'SELECT * FROM conversation_cold_resumes',
            )
          ).rows,
        ).toHaveLength(1);
    } finally {
      f.connection.close();
    }
  },
);

test('a revoked consent callback clears only its own current attempt and continuation data', async () => {
  const f = await fixture();
  const { database } = f.connection;
  try {
    await database.transaction(installFirstWriteSchema);
    const original = f.persisted.captureDeletedConsentRetirement!();
    await f.persisted.paused(f.state);
    await f.persisted.claim(new AbortController().signal);
    const current = f.persisted.captureDeletedConsentRetirement!();
    await database.execute(
      `INSERT INTO conversation_operation_journal
        (request_id, run_id, operation_id, input, refs, status, revision)
        VALUES ('request','run','model','deleted synthetic record','[]','ready',0),
          ('other','other-run','model','independent input','[]','ready',0)`,
    );
    await database.execute(
      'INSERT INTO conversation_cold_resumes VALUES (?, ?, ?)',
      ['request', '{}', 'synthetic'],
    );
    const journal = async () =>
      (
        await database.execute(
          'SELECT request_id, input, status FROM conversation_operation_journal ORDER BY request_id',
        )
      ).rows;
    const independent = {
      request_id: 'other',
      input: 'independent input',
      status: 'ready',
    };
    await original();
    expect(await journal()).toEqual([
      independent,
      {
        request_id: 'request',
        input: 'deleted synthetic record',
        status: 'ready',
      },
    ]);
    await current();
    expect(await journal()).toEqual([
      independent,
      { request_id: 'request', input: null, status: 'invalidated' },
    ]);
    expect(
      (
        await database.execute(
          "SELECT request_id FROM conversation_cold_resumes WHERE request_id = 'request'",
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await database.execute(
          "SELECT status, question, interruption_reason FROM conversation_requests WHERE id = 'request'",
        )
      ).rows,
    ).toEqual([
      {
        status: 'interrupted',
        question: 'Synthetic question',
        interruption_reason: 'read-record-deleted',
      },
    ]);
  } finally {
    f.connection.close();
  }
});
