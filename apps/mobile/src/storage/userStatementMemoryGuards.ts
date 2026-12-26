import { retireTriggerDefinitions } from './triggerDefinition';
import { setupUserStatementInsertGuards } from './userStatementInsertGuards';
import {
  conversationStatementMemory,
  manualHistoryMemory,
} from '../memory/userStatementMemory';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { ManualHistoryEntrySchema } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import type { PersistedMemoryRecord } from '@orot/agent-memory';

/** The original words decide what may be written as a statement memory: the
 * guards below and the writer both check them. A saved memory outlives its
 * words, out of use by AI (see completeSavedMemorySources). Earlier builds deleted
 * it with triggers, which go here. */
export async function setupUserStatementMemoryGuards(sql: SqlExecutor) {
  // Feed the existing engine invalidation channel with removed memory IDs, not raw
  // source IDs, so unrelated record kinds sharing an ID are never fenced.
  await sql.execute(
    "CREATE TRIGGER IF NOT EXISTS user_statement_memory_removed AFTER DELETE ON agent_memory_records WHEN json_extract(OLD.record_json, '$.meta.provenance.reviewState') = 'user_stated' BEGIN INSERT OR IGNORE INTO agent_memory_removed_sources (source_id) VALUES (OLD.id); END",
  );
  const tables = new Set(
    (
      await sql.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map(row => row.name),
  );
  await setupUserStatementInsertGuards(sql, tables);
  await retireTriggerDefinitions(sql, [
    'memory_history_source_removed',
    'memory_history_source_changed',
    'memory_history_source_superseded',
    'memory_conversation_source_removed',
    'memory_conversation_source_changed',
    'memory_conversation_source_hidden',
  ]);
}

export class UserStatementSourceUnavailableError extends Error {}

export async function assertUserStatementMemoryCurrent(
  sql: SqlExecutor,
  record: PersistedMemoryRecord,
) {
  const provenance = record.meta.provenance as
    | {
        reviewState?: string;
        sourceReferences?: { kind: string; id: string }[];
        sourceDates?: { sourceId: string; date: string }[];
      }
    | undefined;
  if (provenance?.reviewState !== 'user_stated') return;
  const references = provenance.sourceReferences;
  if (!references?.length)
    throw new UserStatementSourceUnavailableError(
      'User statement memory requires an original source.',
    );
  for (const ref of references) {
    const result =
      ref.kind === 'manual_history'
        ? await sql.execute(
            'SELECT payload_json FROM manual_history_entries h WHERE h.id = ? AND NOT EXISTS (SELECT 1 FROM manual_history_entries n WHERE n.supersedes_id = h.id)',
            [ref.id],
          )
        : ref.kind === 'conversation_user_statement'
          ? await sql.execute(
              'SELECT a.result_json FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id = a.session_id JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation WHERE a.id = ? AND s.hidden = 0',
              [ref.id],
            )
          : { rows: [] };
    const row = result.rows[0];
    const source =
      ref.kind === 'manual_history'
        ? typeof row?.payload_json === 'string'
          ? ManualHistoryEntrySchema.safeParse(JSON.parse(row.payload_json))
          : undefined
        : undefined;
    const turn = decodeConversationArtifact(row?.result_json);
    const expected = source?.success
      ? manualHistoryMemory(source.data)
      : turn
        ? conversationStatementMemory(turn)
        : undefined;
    if (
      !expected ||
      expected.text !== record.text ||
      expected.kind !== record.meta.kind
    )
      throw new UserStatementSourceUnavailableError(
        'Original user statement was removed or corrected.',
      );
    // Recall reads the structured source date separately from the verbatim text.
    // Both projections have one date: the history recording time or the turn time.
    const sourceDate = expected.provenance?.sourceDates?.[0];
    const proposedDates = provenance.sourceDates;
    if (
      !sourceDate ||
      !Array.isArray(proposedDates) ||
      proposedDates.length !== 1 ||
      proposedDates[0]?.sourceId !== sourceDate.sourceId ||
      proposedDates[0]?.date !== sourceDate.date
    )
      // The original still exists. Abort compaction instead of treating this
      // invalid candidate as a deleted source and discarding the saved row.
      throw new Error(
        'User statement source date does not match the original.',
      );
  }
}
