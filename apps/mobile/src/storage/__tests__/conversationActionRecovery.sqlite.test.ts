import { conversationActionRecoveryFixture as fixture } from '../testSupport/conversationActionRecoveryFixture';
import { stageConversationActionRecovery } from '../conversationActionRecoveryStorage';
import { committedEarlierSave } from '../testSupport/earlierConversationNote';
const signal = new AbortController().signal;

// Actual SQLite transactions; graph execution, native process death and claim are not simulated here.
test('a deleted record takes the recovery of its committed save with it', async () => {
  const f = await fixture();
  try {
    const id = await committedEarlierSave(f.db);
    await f.db.execute('DELETE FROM manual_history_entries WHERE id = ?', [id]);
    expect(
      (await f.db.execute('SELECT * FROM conversation_action_recovery')).rows,
    ).toHaveLength(0);
  } finally {
    f.connection.close();
  }
});

test('Stop retires staged recovery and changed checkpoint bytes cannot be staged again', async () => {
  const f = await fixture();
  try {
    await expect(
      stageConversationActionRecovery(
        f.db,
        { ...f.stage, checkpointBinding: 'different' },
        signal,
      ),
    ).rejects.toThrow();
    await f.requests.interruptRequest(
      'request',
      'session',
      0,
      'interrupted',
      'user-stopped',
    );
    expect(
      (await f.db.execute('SELECT * FROM conversation_action_recovery')).rows,
    ).toHaveLength(0);
  } finally {
    f.connection.close();
  }
});

test('does not attach a new recovery promise to a previously committed result', async () => {
  const f = await fixture();
  try {
    await committedEarlierSave(f.db);
    await expect(
      stageConversationActionRecovery(f.db, f.stage, signal),
    ).rejects.toThrow('existing write');
    expect(
      (await f.db.execute('SELECT status FROM conversation_action_recovery'))
        .rows[0].status,
    ).toBe('committed');
  } finally {
    f.connection.close();
  }
});

test('staging refuses guessed prior-source ownership', async () => {
  const f = await fixture();
  try {
    await expect(
      stageConversationActionRecovery(
        f.db,
        { ...f.stage, sourceRequestId: 'prior' },
        signal,
      ),
    ).rejects.toThrow();
  } finally {
    f.connection.close();
  }
});
