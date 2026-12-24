import type { SqlExecutor } from '@orot/storage';

/** The identity outlives the request, so a removed one is never reused. */
export async function insertActiveConversationRequest(
  tx: SqlExecutor,
  request: {
    readonly id: string;
    readonly sessionId: string;
    readonly question: string;
    readonly createdAt: string;
  },
  version: number,
  inputJson: string | null = null,
) {
  const { id, sessionId, question, createdAt } = request;
  await tx.execute(
    'INSERT INTO conversation_request_identities (id) VALUES (?)',
    [id],
  );
  await tx.execute(
    'INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status, input_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, sessionId, version, question, createdAt, 'active', inputJson],
  );
}
