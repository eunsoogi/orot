import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';

export const conversationHistoryInput = {
  requestId: 'synthetic-action',
  sessionId: 'synthetic-session',
  sessionVersion: 1,
  question: '과거 건강 기록으로 저장해: 예전에 수술한 것 같아요.',
  operation: { operationRunId: 'run-1', operationKey: 'tool-1' },
};

export async function openConversationHistoryFixture() {
  const db = await openMigratedConnection(createHealthEvidenceTestDatabase());

  try {
    await db.database.execute(
      'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version INTEGER, hidden INTEGER)',
    );
    await db.database.execute(
      'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, session_id TEXT, session_version INTEGER, question TEXT, status TEXT)',
    );
    await db.database.execute(
      'INSERT INTO conversation_artifact_sessions VALUES (?, 1, 0)',
      [conversationHistoryInput.sessionId],
    );
    await db.database.execute(
      "INSERT INTO conversation_requests VALUES (?, ?, 1, ?, 'active')",
      [
        conversationHistoryInput.requestId,
        conversationHistoryInput.sessionId,
        conversationHistoryInput.question,
      ],
    );
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
