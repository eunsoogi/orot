import { createConversationColdResumeStorage } from '../../storage/conversationColdResumeStorage';
import { runContinuableConversationWorkflow } from '../conversationWorkflowContinuation';
import { secondPartitionApprovalFixture } from '../testSupport/secondPartitionApprovalFixture';

test('an outdated second partition ends once and a restart does not continue it', async () => {
  const f = await secondPartitionApprovalFixture();
  try {
    const { database } = f.connection;
    const checkpoints = async () =>
      (
        await database.execute(
          'SELECT checkpoint_id FROM langgraph_checkpoints',
        )
      ).rows.length;
    await database.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('unrelated', '2026-11-14T00:00:00Z', '{}')",
    );
    let waiting = 0;
    const result = await runContinuableConversationWorkflow(
      {
        ...f.options,
        execution: {
          ...f.options.execution,
          budget: {
            ...f.options.execution.budget,
            executionLimits: 'unbounded',
            timeoutMs: null,
          },
        },
      },
      { signal: f.controller.signal },
      {
        persisted: f.persisted,
        bindPause: f.bindPause,
        waitForContinue: async () => {
          waiting = await checkpoints();
          // This run has no step limit; far above one step, the database ends a repeating graph.
          await database.execute(`CREATE TEMP TRIGGER refuse_repeating_graph
            BEFORE INSERT ON main.langgraph_checkpoints
            WHEN (SELECT COUNT(*) FROM main.langgraph_checkpoints) >= ${waiting + 40}
            BEGIN SELECT RAISE(ABORT, 'The workflow kept repeating a step.'); END`);
          await database.execute(
            "UPDATE source_records SET payload_json = '[]' WHERE id = 'unrelated'",
          );
          return true;
        },
      },
    );
    expect(result.status).toBe('stale_evidence');
    expect(f.requests).toHaveLength(1);
    expect(await checkpoints()).toBe(waiting + 1);

    // A process that disappears here leaves the request active. The next start only interrupts it.
    await f.requestsStore.interruptRecoveredRequests();
    expect(await f.requestsStore.listInterruptedRequests('session', 0)).toEqual(
      [expect.objectContaining({ interruptionReason: 'process-interrupted' })],
    );
    expect(
      await createConversationColdResumeStorage(database).open({
        requestId: 'request',
        sessionId: 'session',
        sessionVersion: 0,
      }),
    ).toBeUndefined();
    expect(await checkpoints()).toBe(waiting + 1);
    expect(f.requests).toHaveLength(1);
  } finally {
    f.connection.close();
  }
});
