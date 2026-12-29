import type { SqlExecutor } from '@orot/storage';
import {
  CARRIED_SESSION_SUMMARIES_TABLE as summaries,
  CARRIED_SUMMARY_TABLE as summary,
  SESSION_SUMMARY_COPIES,
  emptyCarriedBody,
} from './carriedSummarySchema';
import { replaceTriggerDefinition } from './triggerDefinition';

const starts = 'conversation_session_starts';
const turns = 'conversation_session_turns';

/** This run of the app. JavaScript starts again with every process and never
 * while one lives, so leaving, returning and locking keep the value. */
export const conversationProcess = {
  id: Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join(''),
};

/** Every table that holds a row the conversation shows or sends. */
const stored = [
  'conversation_requests',
  'conversation_artifacts',
  'conversation_direct_photo_replies',
  'conversation_removed_material_questions',
  'conversation_task_cards',
  'conversation_voice_end_markers',
];

/**
 * Where the sessions of a stored conversation begin. The conversation stays
 * one: no row of it is moved, hidden or changed.
 *
 * A start closes the session before it by naming the rows that it holds. A row
 * without a name belongs to the newest session. This is exact where a time is
 * not: the clock can change, and a question that the end of the app interrupted
 * is answered later and still belongs to the session that it was asked in.
 */
export async function setupConversationSessionStarts(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${starts} (
    start INTEGER PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL,
    process_id TEXT NOT NULL)`);
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${turns} (
    session_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    start INTEGER NOT NULL,
    PRIMARY KEY (session_id, turn_id)) WITHOUT ROWID`);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_session_starts_cleared AFTER UPDATE ON conversation_artifact_generation
    WHEN OLD.generation IS NOT NEW.generation BEGIN
    DELETE FROM ${turns}; DELETE FROM ${starts}; END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_session_starts_removed AFTER DELETE ON conversation_artifact_sessions BEGIN
    DELETE FROM ${turns} WHERE session_id = OLD.id;
    DELETE FROM ${starts} WHERE session_id = OLD.id; END`,
  );
}

/** SQL: the start that a stored row was named for, or NULL in the newest session. */
const namedStart = (sessionId: string, id: string) =>
  `(SELECT n.start FROM ${turns} n WHERE n.session_id = ${sessionId} AND n.turn_id = ${id})`;

/** SQL: the row with this alias belongs to the newest session of its conversation. */
export const inNewestSession = (row: string) =>
  `${namedStart(`${row}.session_id`, `${row}.id`)} IS NULL`;

/** SQL: both rows belong to one session. A NULL `other` means the newest one. */
export const inSessionOf = (sessionId: string, id: string, other: string) =>
  `${namedStart(sessionId, id)} IS ${namedStart(sessionId, other)}`;

/** SQL: the recorded start of the session that holds the row. 0 before the
 * first recorded start. */
export const recordedStart = (sessionId: string, id: string) =>
  `coalesce(${namedStart(sessionId, id)}, ${newestStart(sessionId)}, 0)`;
export const newestStart = (sessionId: string) =>
  `(SELECT max(b.start) FROM ${starts} b WHERE b.session_id = ${sessionId})`;

/** Which of the named rows belong to a session before the newest one. */
export const turnsBeforeSessionReader =
  (database: SqlExecutor, ensure: () => Promise<void>) =>
  async (sessionId: string, ids: readonly string[]) => {
    await ensure();
    const { rows } = await database.execute(
      `SELECT turn_id FROM ${turns} WHERE session_id = ? AND turn_id IN (SELECT value FROM json_each(?))`,
      [sessionId, JSON.stringify(ids)],
    );
    return new Set(rows.map(row => String(row.turn_id)));
  };

const newestOf = async (tx: SqlExecutor, sessionId: string) =>
  (
    await tx.execute(
      `SELECT start, process_id FROM ${starts} WHERE session_id = ? ORDER BY start DESC LIMIT 1`,
      [sessionId],
    )
  ).rows[0];

/** Record a start when this process uses the conversation for the first time.
 * Later calls in the same process only read. */
export async function startConversationSession(
  tx: SqlExecutor,
  sessionId: string,
) {
  const newest = await newestOf(tx, sessionId);
  if (newest?.process_id === conversationProcess.id) return;
  let start = Number(newest?.start ?? 0);
  for (const table of stored)
    await tx.execute(
      `INSERT OR IGNORE INTO ${turns} (session_id, turn_id, start)
        SELECT session_id, id, ? FROM ${table} WHERE session_id = ?`,
      [start, sessionId],
    );
  const { rows: held } = await tx.execute(
    `SELECT 1 FROM ${turns} WHERE session_id = ? AND start = ? LIMIT 1`,
    [sessionId, start],
  );
  if (newest && !held.length)
    // Nothing was said since the last start, so that session begins here.
    await tx.execute(`UPDATE ${starts} SET process_id = ? WHERE start = ?`, [
      conversationProcess.id,
      start,
    ]);
  else {
    await tx.execute(
      `INSERT INTO ${starts} (start, session_id, process_id)
        SELECT coalesce(max(start), 0) + 1, ?, ? FROM ${starts}`,
      [sessionId, conversationProcess.id],
    );
    start = Number((await newestOf(tx, sessionId))?.start ?? 0);
  }
  await keepSummaryForSession(tx, start);
}

/** The session starts with the summary stored now. The few starts before it keep
 * theirs, for a question that the end of the app cut and that continues later. */
export const summarySlot = (start: number) => start % SESSION_SUMMARY_COPIES;

async function keepSummaryForSession(tx: SqlExecutor, start: number) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [summaries],
  );
  if (!rows.length) return;
  // The same size over the old text, as for the summary itself.
  await tx.execute(
    `INSERT INTO ${summaries} (slot, body) VALUES (?, coalesce((SELECT body FROM ${summary}), ${emptyCarriedBody}))
      ON CONFLICT (slot) DO UPDATE SET body = excluded.body`,
    [summarySlot(start)],
  );
}
