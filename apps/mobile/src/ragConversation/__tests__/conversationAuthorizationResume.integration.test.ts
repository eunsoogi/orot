import { runContinuableConversationWorkflow } from '../conversationWorkflowContinuation';
import { secondPartitionApprovalFixture } from '../testSupport/secondPartitionApprovalFixture';

test('second partition approval resumes the real graph without replaying first partition', async () => {
  const f = await secondPartitionApprovalFixture();
  try {
    const waitForContinue = jest.fn(async () => {
      expect(f.requests).toHaveLength(1);
      expect(
        await f.requestsStore.listInterruptedRequests('session', 0),
      ).toEqual([
        expect.objectContaining({ interruptionReason: 'decision-required' }),
      ]);
      const records = (
        await f.connection.database.execute(
          "SELECT status FROM conversation_operation_journal WHERE operation_id NOT LIKE '%:context' ORDER BY operation_id",
        )
      ).rows;
      expect(records.map(row => row.status)).toEqual(['completed', 'ready']);
      return true; // Explicit synthetic user Continue, never a new send.
    });
    const result = await runContinuableConversationWorkflow(
      f.options,
      { signal: f.controller.signal },
      { persisted: f.persisted, bindPause: f.bindPause, waitForContinue },
    );
    expect(result.status).toBe('result');
    expect(waitForContinue).toHaveBeenCalledTimes(1);
    expect(f.requests).toHaveLength(2);
    expect(f.consent.authorize).toHaveBeenCalledTimes(3);
    if (result.status === 'result')
      expect(result.value).toEqual({ sections: ['evidence-0', 'evidence-1'] });
    expect(JSON.stringify(result.checkpoint)).not.toContain(
      'Synthetic complete facts',
    );
  } finally {
    f.connection.close();
  }
});

test('source removal during approval pause prevents any further dispatch', async () => {
  const f = await secondPartitionApprovalFixture();
  try {
    const running = runContinuableConversationWorkflow(
      f.options,
      { signal: f.controller.signal },
      {
        persisted: f.persisted,
        bindPause: f.bindPause,
        waitForContinue: async () => {
          expect(f.requests).toHaveLength(1);
          await f.connection.database.execute(
            "DELETE FROM source_records WHERE id = 'source-0'",
          );
          return true;
        },
      },
    );
    await expect(running).rejects.toThrow('sources');
    expect(f.requests).toHaveLength(1);
    expect(
      (
        await f.connection.database.execute(
          'SELECT result FROM conversation_operation_journal',
        )
      ).rows.every(row => row.result === null),
    ).toBe(true);
  } finally {
    f.connection.close();
  }
});

test('Stop during approval pause retires the same graph without dispatching another partition', async () => {
  const f = await secondPartitionApprovalFixture();
  try {
    await runContinuableConversationWorkflow(
      f.options,
      { signal: f.controller.signal },
      {
        persisted: f.persisted,
        bindPause: f.bindPause,
        waitForContinue: async () => {
          await f.requestsStore.interruptRequest(
            'request',
            'session',
            0,
            'interrupted',
            'user-stopped',
          );
          f.controller.abort();
          return false;
        },
      },
    );
    expect(f.requests).toHaveLength(1);
    expect(
      (
        await f.connection.database.execute(
          'SELECT * FROM conversation_operation_journal',
        )
      ).rows,
    ).toHaveLength(0);
  } finally {
    f.connection.close();
  }
});

test('late approval after Stop cannot dispatch a second partition', async () => {
  const f = await secondPartitionApprovalFixture();
  try {
    let approve!: (value: 'authorized') => void;
    let waiting!: () => void;
    const pendingApproval = new Promise<void>(resolve => {
      waiting = resolve;
    });
    let approvals = 0;
    f.consent.authorize.mockImplementation(async () => {
      approvals += 1;
      if (approvals === 1) return 'authorized';
      waiting();
      return new Promise<'authorized'>(resolve => {
        approve = resolve;
      });
    });
    const running = runContinuableConversationWorkflow(
      f.options,
      { signal: f.controller.signal },
      {
        persisted: f.persisted,
        bindPause: f.bindPause,
        waitForContinue: async () => false,
      },
    );
    await pendingApproval;
    await f.requestsStore.interruptRequest(
      'request',
      'session',
      0,
      'interrupted',
      'user-stopped',
    );
    f.controller.abort();
    await running;
    approve('authorized');
    await Promise.resolve();
    expect(f.requests).toHaveLength(1);
  } finally {
    f.connection.close();
  }
});
