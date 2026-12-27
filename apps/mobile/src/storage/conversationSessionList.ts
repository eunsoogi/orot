import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { removedMaterialQuestionCurrent } from './removedMaterialQuestion';
import { replaceTriggerDefinition } from './triggerDefinition';
import { setupConversationArtifactTitles } from './conversationSessionTitles';
import { treatmentSessionPrefix } from './treatmentSessionIdentity';

/** A session History may list, for `conversation_artifact_sessions s` joined
 * to the current generation. The activity index stores only these sessions,
 * so its row count is the number of listed conversations. */
export const listableConversationSession = `s.hidden = 0 AND typeof(s.id) = 'text' AND length(s.id) > 0
       AND s.id NOT LIKE '${treatmentSessionPrefix}%'
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991`;
const listableSessions = `SELECT s.id FROM conversation_artifact_sessions s
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE ${listableConversationSession}`;

/** Every row that can make a session visible in History, with its time.
 * `scope` limits each source to a set of session ids (an SQL list operand).
 * History lists a session only when this yields at least one row for it. */
export function conversationSessionActivity(scope?: string) {
  const own = (column: string) => (scope ? ` WHERE ${column} IN ${scope}` : '');
  const and = (column: string) => (scope ? ` AND ${column} IN ${scope}` : '');
  return `SELECT session_id, created_at FROM conversation_artifacts${own('session_id')}
       UNION ALL SELECT q.session_id, q.created_at FROM conversation_removed_material_questions q
         WHERE ${removedMaterialQuestionCurrent}${and('q.session_id')}
       UNION ALL SELECT session_id, created_at FROM conversation_direct_photo_replies${own('session_id')}
       UNION ALL SELECT session_id, created_at FROM conversation_tool_events${own('session_id')}
       UNION ALL SELECT session_id, created_at FROM conversation_task_cards${own('session_id')}
       UNION ALL SELECT session_id, created_at FROM conversation_voice_end_markers INDEXED BY conversation_voice_end_markers_timeline${own('session_id')}
       UNION ALL SELECT r.session_id, r.created_at FROM conversation_requests r JOIN conversation_artifact_sessions rs ON rs.id = r.session_id AND rs.version = r.session_version WHERE (r.status IN ('active', 'interrupted') OR (r.status = 'completed' AND r.local_outcome_json IS NOT NULL))${and('r.session_id')}`;
}

/** Only canonical UTC instants order History, as on the aggregate query. */
export const canonicalActivityTime = (column: string) =>
  `${column} = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(${column}))`;

// Never rely on a conflict clause here: the statement that fires a trigger
// (an upsert or INSERT OR REPLACE) overrides the trigger's own conflict policy.
const markWhere = (select: string) =>
  `INSERT INTO conversation_session_list_pending (session_id) SELECT DISTINCT m.session_id FROM (${select}) m WHERE m.session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM conversation_session_list_pending p WHERE p.session_id = m.session_id);`;
const mark = (sessionId: string) =>
  markWhere(`SELECT ${sessionId} AS session_id`);
// A removed question is current only while no artifact, request or completion
// shares its id, so a change to any of those also marks the question's session.
const markQuestion = (id: string) =>
  markWhere(
    `SELECT session_id FROM conversation_removed_material_questions WHERE id = ${id}`,
  );
const sessionRowTables = [
  'conversation_artifacts',
  'conversation_removed_material_questions',
  'conversation_direct_photo_replies',
  'conversation_tool_events',
  'conversation_task_cards',
  'conversation_voice_end_markers',
  'conversation_requests',
  'conversation_completions',
] as const;
const questionIdColumns: Partial<
  Record<(typeof sessionRowTables)[number], readonly string[]>
> = {
  conversation_artifacts: ['id'],
  conversation_requests: ['id'],
  conversation_completions: ['request_id', 'message_id'],
};

const totalTriggers = [
  'conversation_session_list_total_insert',
  'conversation_session_list_total_delete',
] as const;

function triggerDefinitions() {
  const triggers: string[] = [];
  const short = (table: string) => table.replace(/^conversation_/u, '');
  for (const table of sessionRowTables) {
    const ids = questionIdColumns[table] ?? [];
    const body = (row: 'NEW' | 'OLD') =>
      [
        mark(`${row}.session_id`),
        ...ids.map(column => markQuestion(`${row}.${column}`)),
      ].join(' ');
    triggers.push(
      `CREATE TRIGGER conversation_session_list_${short(table)}_insert AFTER INSERT ON ${table} BEGIN ${body('NEW')} END`,
      `CREATE TRIGGER conversation_session_list_${short(table)}_update AFTER UPDATE ON ${table} BEGIN ${body('OLD')} ${body('NEW')} END`,
      `CREATE TRIGGER conversation_session_list_${short(table)}_delete AFTER DELETE ON ${table} BEGIN ${body('OLD')} END`,
    );
  }
  triggers.push(
    `CREATE TRIGGER conversation_session_list_deleted_marker_insert AFTER INSERT ON conversation_deleted_artifacts BEGIN ${markQuestion('NEW.id')} END`,
    `CREATE TRIGGER conversation_session_list_deleted_marker_delete AFTER DELETE ON conversation_deleted_artifacts BEGIN ${markQuestion('OLD.id')} END`,
    `CREATE TRIGGER conversation_session_list_removed_session_insert AFTER INSERT ON conversation_artifact_removed_sessions BEGIN ${mark('NEW.id')} END`,
    `CREATE TRIGGER conversation_session_list_removed_session_delete AFTER DELETE ON conversation_artifact_removed_sessions BEGIN ${mark('OLD.id')} END`,
    // Version, visibility and generation decide which requests and removed questions count.
    `CREATE TRIGGER conversation_session_list_session_insert AFTER INSERT ON conversation_artifact_sessions BEGIN ${mark('NEW.id')} END`,
    `CREATE TRIGGER conversation_session_list_session_update AFTER UPDATE ON conversation_artifact_sessions BEGIN ${mark('OLD.id')} ${mark('NEW.id')} END`,
    `CREATE TRIGGER conversation_session_list_session_delete AFTER DELETE ON conversation_artifact_sessions BEGIN ${mark('OLD.id')} END`,
    `CREATE TRIGGER conversation_session_list_generation_update AFTER UPDATE ON conversation_artifact_generation BEGIN ${markWhere('SELECT id AS session_id FROM conversation_artifact_sessions')} END`,
  );
  // Keep the listed total beside the index, so the first page never counts it.
  triggers.push(
    `CREATE TRIGGER ${totalTriggers[0]} AFTER INSERT ON conversation_session_list BEGIN UPDATE conversation_session_list_total SET listed = listed + 1 WHERE singleton = 1; END`,
    `CREATE TRIGGER ${totalTriggers[1]} AFTER DELETE ON conversation_session_list BEGIN UPDATE conversation_session_list_total SET listed = listed - 1 WHERE singleton = 1; END`,
  );
  return triggers;
}

/** Bring the index and its total in line once, for a new or earlier file. An
 * earlier index also held sessions History does not list. */
async function installSessionTotal(tx: SqlExecutor) {
  await tx.execute(
    `DELETE FROM conversation_session_list WHERE session_id NOT IN (${listableSessions})`,
  );
  await tx.execute(
    'INSERT OR REPLACE INTO conversation_session_list_total (singleton, listed) SELECT 1, count(*) FROM conversation_session_list',
  );
}

/** A per-session History record: last activity only, never private text.
 *
 * Every write that can change a session's eligibility or time marks it pending
 * in the same statement. History reads settled records from the time index and
 * computes pending sessions from their rows, so the list equals the aggregate
 * at every commit. Installation settles one bounded batch and background
 * maintenance settles later writes (`useRecentOrdinaryIndexMaintenance`), so
 * the live query covers only recently used sessions and listing never writes. */
export async function setupConversationSessionList(
  tx: SqlExecutor,
  options?: { settleOnInstall: boolean },
) {
  const existing = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_session_list'",
  );
  const counted = await tx.execute(
    "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('conversation_session_list_total', ?, ?)",
    [...totalTriggers],
  );
  const install = !existing.rows.length || counted.rows[0]?.n !== 3;
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_session_list_total (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), listed INTEGER NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_session_list_pending (session_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_session_list (session_id TEXT PRIMARY KEY NOT NULL, updated_at TEXT NOT NULL) WITHOUT ROWID',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_session_list_activity ON conversation_session_list (updated_at DESC, session_id DESC)',
  );
  // Existing conversations are kept as they are and listed from their rows until settled.
  if (!existing.rows.length)
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_session_list_pending (session_id) SELECT id FROM conversation_artifact_sessions',
    );
  for (const sql of triggerDefinitions())
    await replaceTriggerDefinition(tx, sql);
  if (install) await installSessionTotal(tx);
  await setupConversationArtifactTitles(tx);
  if (install && options?.settleOnInstall)
    await settlePendingSessions(tx, settleBatch);
}

// Large enough that a typical history settles in one setup after an upgrade,
// small enough to keep each write transaction short.
const settleBatch = 500;

/** Settle at most one batch of pending sessions. Returns whether any remain. */
export async function settleConversationSessionList(
  database: SqlDatabase,
  limit = settleBatch,
) {
  let remaining = false;
  await database.transaction(async tx => {
    remaining = await settlePendingSessions(tx, limit);
  });
  return remaining;
}

async function settlePendingSessions(tx: SqlExecutor, limit: number) {
  const pending = await tx.execute(
    'SELECT session_id FROM conversation_session_list_pending ORDER BY session_id LIMIT ?',
    [limit + 1],
  );
  const remaining = pending.rows.length > limit;
  // Nothing to settle writes nothing, so idle maintenance stays read-only.
  const ids = JSON.stringify(
    pending.rows.slice(0, limit).map(row => row.session_id),
  );
  if (ids === '[]') return false;
  const scope = '(SELECT value FROM json_each(?))';
  await tx.execute(
    `DELETE FROM conversation_session_list WHERE session_id IN ${scope}`,
    [ids],
  );
  const params = Array.from({ length: 8 }, () => ids);
  await tx.execute(
    `INSERT INTO conversation_session_list (session_id, updated_at)
       SELECT a.session_id, MAX(a.created_at) FROM (${conversationSessionActivity(scope)}) a
       WHERE ${canonicalActivityTime('a.created_at')}
         AND a.session_id IN (${listableSessions} AND s.id IN ${scope})
       GROUP BY a.session_id`,
    params,
  );
  await tx.execute(
    `DELETE FROM conversation_session_list_pending WHERE session_id IN ${scope}`,
    [ids],
  );
  return remaining;
}

export const conversationSessionListPending =
  'conversation_session_list_pending';
/** One short background step; true once no written session is left. */
export async function advanceConversationSessionList(
  tx: SqlExecutor,
  current: () => boolean,
) {
  const remaining = await settlePendingSessions(tx, 64);
  // The owner can retire while the step runs; roll its batch back.
  if (!current()) throw new Error('Conversation list owner changed.');
  return !remaining;
}
