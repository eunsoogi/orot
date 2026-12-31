import type { AgentMemoryService } from '@orot/agent-memory';
import type { SqlDatabase } from '@orot/storage';
import { decodeConversationArtifact } from '../../storage/conversationArtifactCodec';
import { hasStorageTable } from '../../storage/storageTableExists';
import { conversationStatementMemory } from '../userStatementMemory';
import { processStatementMemoryJobs } from '../userStatementMemoryProcessing';

type Memory = Pick<AgentMemoryService, 'remember'>;

/** Keeps each stored message of the person as earlier versions of the app did:
 * once for the same words, and never again after a removal. */
export async function keepEarlierStatements(
  database: SqlDatabase,
  memory: Memory,
) {
  if (!(await hasStorageTable(database, 'conversation_artifacts'))) return;
  const { rows } = await database.execute(
    `SELECT a.result_json FROM conversation_artifacts a
     JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0 ORDER BY a.rowid`,
  );
  const said = new Set<string>();
  for (const row of rows) {
    const message = decodeConversationArtifact(row.result_json);
    const copy = message && conversationStatementMemory(message);
    if (!copy || said.has(message.question)) continue;
    // The store refuses a copy of something that the person has removed.
    const kept = await memory.remember(copy).catch(() => undefined);
    if (kept) said.add(message.question);
  }
}

/** The background work of an earlier version: messages, then notes. */
export async function processAsEarlier(
  database: SqlDatabase,
  memory: Memory,
  active?: () => boolean,
) {
  await keepEarlierStatements(database, memory);
  return processStatementMemoryJobs(database, memory, active);
}
