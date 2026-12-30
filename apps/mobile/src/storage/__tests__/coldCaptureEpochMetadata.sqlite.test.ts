import { namingReadMemories } from '../../aiFeatures/integration/readMemories';
import { saveConversationColdBoundary } from '../saveConversationColdBoundary';
import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';

test.each([false, true])(
  'failed cold capture retains memory identity only in its original epoch (%s)',
  async changed => {
    const f = await conversationWorkflowContinuationFixture();
    try {
      const db = f.connection.database;
      const request = {
        requestId: 'request',
        sessionId: 'session',
        sessionVersion: 0,
      };
      await db.execute(
        "UPDATE conversation_workflow_resumes SET boundary = '{}', checkpoint_id = '0001' WHERE request_id = 'request'",
      );
      const epoch = (
        await db.execute(
          'SELECT value FROM conversation_journal_epoch WHERE id=1',
        )
      ).rows[0]?.value as number;
      const capture = saveConversationColdBoundary(db, request, async () =>
        namingReadMemories(
          () => ['synthetic-memory'],
          async () => {
            if (changed) {
              await db.execute(
                "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('outside', '2026-11-14T00:00:00Z', '{}')",
              );
              await db.execute(
                "DELETE FROM source_records WHERE id = 'outside'",
              );
            }
            throw new Error('synthetic capture failure');
          },
        ),
      );
      await expect(
        capture({
          options: f.options,
          checkpoint: f.state,
          checkpointId: '0001',
          attempt: 0,
          submittedInput: null,
          recoverySourceEpoch: epoch,
        }),
      ).rejects.toThrow('synthetic capture failure');
      const row = (
        await db.execute(
          "SELECT boundary FROM conversation_workflow_resumes WHERE request_id='request'",
        )
      ).rows[0];
      expect(JSON.parse(String(row?.boundary))).toEqual(
        changed ? {} : { readMemories: ['synthetic-memory'] },
      );
    } finally {
      f.connection.close();
    }
  },
);
