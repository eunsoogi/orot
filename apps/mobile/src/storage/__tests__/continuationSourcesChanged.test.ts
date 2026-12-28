import { ContinuationSourcesChangedError } from '../continuationSourcesChanged';
import { conversationWorkflowContinuationFixture as fixture } from '../testSupport/conversationWorkflowContinuationFixture';

test('only changed sources are reported as changed', async () => {
  const f = await fixture();
  const refusal = () =>
    f.persisted.claim(new AbortController().signal).then(
      () => undefined,
      (error: unknown) => error,
    );
  try {
    await f.persisted.paused(f.state);
    f.validate.mockResolvedValue(false);
    expect(String(await refusal())).toContain('could not be confirmed');
    await f.connection.database.execute(
      `INSERT INTO conversation_operation_journal
      (request_id, run_id, operation_id, status, revision)
      VALUES ('request', 'run', 'model-1', 'invalidated', 0)`,
    );
    expect(await refusal()).toBeInstanceOf(ContinuationSourcesChangedError);
    await f.connection.database.execute(
      `UPDATE langgraph_checkpoints SET checkpoint =
      CAST(replace(CAST(checkpoint AS TEXT), '"0001"', '"0002"') AS BLOB)`,
    );
    const moved = await refusal();
    expect(String(moved)).toContain('Workflow checkpoint changed.');
    expect(moved).not.toBeInstanceOf(ContinuationSourcesChangedError);
  } finally {
    f.connection.close();
  }
});
