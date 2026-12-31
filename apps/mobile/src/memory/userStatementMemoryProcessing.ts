import type { AgentMemoryService } from '@orot/agent-memory';
import type { SqlDatabase } from '@orot/storage';
import { readManualHistoryEntry } from '@orot/storage';
import { listNotesWithoutConversation } from '../storage/conversationNoteSources';
import { ensureStatementMemoryJobs } from '../storage/userStatementMemoryJobs';
import { isTooLongForMemory, manualHistoryMemory } from './userStatementMemory';

/** Drain a bounded batch locally. Failure leaves the identity queued; deleting or
 * correcting its authoritative source makes the subsequent write fail closed. */
export async function processStatementMemoryJobs(
  database: SqlDatabase,
  memory: Pick<AgentMemoryService, 'remember'>,
  active: () => boolean = () => true,
) {
  await ensureStatementMemoryJobs(database);
  // Earlier versions kept every message here, whatever the switch said. Only a
  // change of the conversation keeps what the person says now.
  await database.execute(
    "DELETE FROM user_statement_memory_jobs WHERE source_kind <> 'manual_history'",
  );
  const jobs = await database.execute(
    'SELECT source_kind, source_id FROM user_statement_memory_jobs ORDER BY rowid LIMIT 10',
  );
  // A note that no lookup may return is not embedded either.
  const orphans = new Set(await listNotesWithoutConversation(database));
  let failed = 0;
  for (const row of jobs.rows) {
    try {
      if (!active()) return { failed };
      const id = String(row.source_id);
      let candidate;
      if (!orphans.has(id)) {
        const source = await readManualHistoryEntry(database, id);
        const newer = await database.execute(
          'SELECT id FROM manual_history_entries WHERE supersedes_id = ? LIMIT 1',
          [id],
        );
        if (source && !newer.rows.length)
          candidate = manualHistoryMemory(source);
      }
      if (!active()) return { failed };
      if (candidate && isTooLongForMemory(candidate)) candidate = undefined;
      if (candidate) await memory.remember(candidate);
      await database.execute(
        'DELETE FROM user_statement_memory_jobs WHERE source_kind = ? AND source_id = ?',
        [String(row.source_kind), id],
      );
    } catch {
      // Retain this job but do not starve unrelated sources behind one failed embed.
      failed += 1;
      // Rotate a failed identity behind untouched jobs; a missing model must not
      // permanently starve later sources. UPDATE cannot recreate a deleted job.
      await database
        .execute(
          'UPDATE user_statement_memory_jobs SET rowid = (SELECT coalesce(max(rowid), 0) + 1 FROM user_statement_memory_jobs) WHERE source_kind = ? AND source_id = ?',
          [String(row.source_kind), String(row.source_id)],
        )
        .catch(() => {});
    }
  }
  return { failed };
}

/** Migration is additive: enqueue current originals, retaining unknown dates and full lineage.
 * It includes automatic notes saved before they were readable; the bounded worker
 * takes them step by step. */
export async function enqueueExistingHistoryMemories(database: SqlDatabase) {
  await ensureStatementMemoryJobs(database);
  await database.execute(
    "INSERT OR IGNORE INTO user_statement_memory_jobs (source_kind, source_id) SELECT 'manual_history', h.id FROM manual_history_entries h WHERE NOT EXISTS (SELECT 1 FROM manual_history_entries newer WHERE newer.supersedes_id = h.id) AND NOT EXISTS (SELECT 1 FROM agent_memory_records m WHERE json_extract(m.record_json, '$.meta.memoryKey') = 'manual-history-memory:' || h.id) AND h.id NOT IN (SELECT value FROM json_each(?))",
    [JSON.stringify(await listNotesWithoutConversation(database))],
  );
}
