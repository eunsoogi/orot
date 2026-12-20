/** Oracle and synthetic rows for History activity record tests (#4058). */
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { listConversationSessionPage } from '../conversationSessionPages';
import { removedMaterialQuestionCurrent } from '../removedMaterialQuestion';
import { treatmentSessionPrefix } from '../treatmentSessionIdentity';

// The aggregate History query on main before the activity record (#4058), kept as the oracle.
export async function aggregateSessions(database: SqlDatabase) {
  const result = await database.execute(
    `SELECT s.id, s.version, MAX(a.created_at) AS updated_at
     FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     JOIN (SELECT session_id, created_at FROM conversation_artifacts
       UNION ALL SELECT q.session_id, q.created_at FROM conversation_removed_material_questions q
         WHERE ${removedMaterialQuestionCurrent}
       UNION ALL SELECT session_id, created_at FROM conversation_direct_photo_replies
       UNION ALL SELECT session_id, created_at FROM conversation_tool_events
       UNION ALL SELECT session_id, created_at FROM conversation_task_cards
       UNION ALL SELECT session_id, created_at FROM conversation_voice_end_markers INDEXED BY conversation_voice_end_markers_timeline
       UNION ALL SELECT r.session_id, r.created_at FROM conversation_requests r JOIN conversation_artifact_sessions rs ON rs.id = r.session_id AND rs.version = r.session_version WHERE r.status IN ('active', 'interrupted') OR (r.status = 'completed' AND r.local_outcome_json IS NOT NULL)) a ON a.session_id = s.id
     WHERE s.hidden = 0 AND typeof(s.id) = 'text' AND length(s.id) > 0
       AND s.id NOT LIKE ?
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991
       AND a.created_at = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(a.created_at))
     GROUP BY s.id, s.version
     ORDER BY updated_at DESC, s.id DESC`,
    [`${treatmentSessionPrefix}%`],
  );
  return result.rows.map(row => ({
    id: row.id,
    updatedAt: row.updated_at,
    version: row.version,
  }));
}

export async function pagedSessions(database: SqlDatabase, limit: number) {
  const items: unknown[] = [];
  let cursor: { updatedAt: string; id: string } | undefined;
  do {
    const page = await listConversationSessionPage(database, cursor, limit);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

export async function pendingCount(database: SqlDatabase) {
  const result = await database.execute(
    'SELECT count(*) AS n FROM conversation_session_list_pending',
  );
  return result.rows[0]!.n;
}

export async function expectSameAsAggregate(database: SqlDatabase) {
  const expected = await aggregateSessions(database);
  for (const limit of [1, 2, 50])
    expect(await pagedSessions(database, limit)).toEqual(expected);
  expect((await listConversationSessionPage(database)).total).toBe(
    expected.length,
  );
  return expected;
}

export const at = (minute: number) =>
  new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString();

export async function seed(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  const run = (sql: string, params: (string | number)[] = []) =>
    database.execute(sql, params);
  for (const id of ['answer', 'tool', 'card', 'voice', 'photo', 'request']) {
    await run(
      'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
      [id, generation],
    );
  }
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation, hidden) VALUES (?, ?, 1)',
    ['hidden', generation],
  );
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
    [`${treatmentSessionPrefix}synthetic`, generation],
  );
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
    ['older-generation', generation - 1],
  );
  for (const [id, session, minute] of [
    ['a1', 'answer', 1],
    ['a2', 'answer', 9],
    ['h1', 'hidden', 30],
    ['t1', `${treatmentSessionPrefix}synthetic`, 31],
    ['g1', 'older-generation', 32],
  ] as const)
    await run(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [id, session, at(minute), '{}'],
    );
  // A non-canonical time never orders History.
  await run(
    "INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('bad', 'answer', 'broken', '{}')",
  );
  await run(
    "INSERT INTO conversation_tool_events VALUES ('tool', 'm', ?, 'run', 'call', '{}')",
    [at(3)],
  );
  await run(
    "INSERT INTO conversation_task_cards VALUES ('card', 'task', ?, 0, '{}')",
    [at(4)],
  );
  await run(
    "INSERT INTO conversation_voice_end_markers VALUES ('voice', 'end', ?, 7)",
    [at(4)],
  );
  await run(
    "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES ('p1', 'photo', ?, 'reply')",
    [at(6)],
  );
  await run(
    "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('r1', 'request', 0, 'q', ?, 'active')",
    [at(7)],
  );
  return { storage, generation, run };
}
