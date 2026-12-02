import type { SqlExecutor } from '@orot/storage';
import type { AgentMemoryHit } from '@orot/agent-memory';
import { conversationStatementMemory } from '../memory/userStatementMemory';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import {
  authoredMemorySuppressionTable as suppression,
  authoredRetirementCleanupReady,
} from './authoredMemoryRetirementSchema';

type Projected = Omit<AgentMemoryHit, 'score'>;
const sourceKind = 'conversation_user_statement';

/** Only canonical projections of a single completed conversation source are
 * admitted here. Manual projections and ambiguous historical rows stay separate. */
export function authoredMemorySource(memory: Projected) {
  const { sourceIds, sourceReferences, sourceDates, reviewState } =
    memory.provenance;
  if (
    reviewState !== 'user_stated' ||
    sourceIds.length !== 1 ||
    sourceReferences?.length !== 1 ||
    sourceDates?.length !== 1
  )
    return;
  const id = sourceIds[0]!;
  const ref = sourceReferences[0]!;
  const date = sourceDates[0]!;
  if (
    ref.kind !== sourceKind ||
    ref.id !== id ||
    date.sourceId !== id ||
    memory.memoryKey !== 'conversation-statement:' + id
  )
    return;
  return { id, createdAt: date.date };
}

/** Bind the suppression key to a positively reread, exact active original.
 * The original and its conversation are only read and are never deleted. */
export async function retireAuthoredMemorySource(
  tx: SqlExecutor,
  memory: Projected,
) {
  const source = authoredMemorySource(memory);
  if (!source || !(await authoredRetirementCleanupReady(tx))) return false;
  const { rows } = await tx.execute(
    `
    SELECT a.result_json FROM conversation_artifacts a
    JOIN conversation_artifact_sessions s ON s.id = a.session_id
    JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
    WHERE a.id = ? AND a.created_at = ? AND s.hidden = 0`,
    [source.id, source.createdAt],
  );
  if (rows.length !== 1) return false;
  const original = decodeConversationArtifact(rows[0]?.result_json);
  const canonical = original && conversationStatementMemory(original);
  if (
    !original ||
    !canonical ||
    original.id !== source.id ||
    original.createdAt !== source.createdAt ||
    canonical.text !== memory.text ||
    canonical.kind !== memory.kind ||
    canonical.memoryKey !== memory.memoryKey
  )
    return false;
  await tx.execute(
    `INSERT INTO ${suppression} (source_id, created_at) VALUES (?, ?)`,
    [source.id, source.createdAt],
  );
  await tx.execute(
    "DELETE FROM user_statement_memory_jobs WHERE source_kind = 'conversation_user_statement' AND source_id = ?",
    [source.id],
  );
  return true;
}
