import { setupFinalSaveEvidence } from '../testSupport/finalSaveEvidenceFixture';

test.each([
  "UPDATE conversation_completions SET message_id = 'another-message'",
  "UPDATE conversation_completions SET session_id = 'another-session'",
  "UPDATE conversation_completions SET request_id = 'another-request'",
  'DELETE FROM conversation_completions',
])(
  'rolls back a final save if its completion link is changed by %s',
  async mutation => {
    const host = await setupFinalSaveEvidence();
    try {
      await host.database.execute(
        'CREATE TRIGGER synthetic_completion_link AFTER INSERT ON conversation_completions BEGIN ' +
          mutation +
          '; END',
      );
      await expect(host.store.append(host.artifact)).rejects.toThrow(
        'Conversation completion ownership changed.',
      );
      await host.assertRolledBack();
    } finally {
      host.close();
    }
  },
);
