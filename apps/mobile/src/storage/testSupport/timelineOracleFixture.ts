/** Oracle and synthetic rows for the bounded conversation timeline. */
import type { SqlDatabase } from '@orot/storage';
import type { ConversationHistoryCursor } from '../../ragConversation/conversationHistoryPage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { removedMaterialQuestionCurrent } from '../removedMaterialQuestion';
import { treatmentArtifactPredicate } from '../treatmentSessionIdentity';

/** The whole-session statement the timeline used before each source had a
 * limit, kept as the oracle for every page. */
export async function wholeSessionTimeline(
  database: SqlDatabase,
  sessionId: string,
  displayOnly: boolean,
) {
  const { rows } = await database.execute(
    `SELECT * FROM (WITH candidates AS (
      SELECT a.id, a.created_at, 'turn' AS kind, 1 AS priority FROM conversation_artifacts a WHERE a.session_id = ?1 AND NOT (${treatmentArtifactPredicate})
      ${
        displayOnly
          ? `UNION ALL SELECT id, created_at, 'turn', 1 FROM conversation_direct_photo_replies WHERE session_id = ?1
      UNION ALL SELECT q.id, q.created_at, 'turn', 4 FROM conversation_removed_material_questions q WHERE q.session_id=?1 AND ${removedMaterialQuestionCurrent}`
          : ''
      }
      UNION ALL SELECT message_id, MAX(created_at), 'turn', 2 FROM conversation_tool_events WHERE session_id = ?1 GROUP BY message_id
      UNION ALL SELECT id, created_at, 'turn', 3 FROM conversation_requests WHERE session_id = ?1 AND session_version = 0 AND (status = 'interrupted' OR (?2 = 1 AND status = 'completed' AND local_outcome_json IS NOT NULL))
      UNION ALL SELECT id, created_at, 'task', 2 FROM conversation_task_cards WHERE session_id = ?1
      UNION ALL SELECT id, created_at, 'task', 3 FROM conversation_voice_end_markers WHERE session_id = ?1
      UNION ALL SELECT 'treatment:' || a.id, a.created_at, 'task', 1 FROM conversation_artifacts a WHERE a.session_id = ?1 AND (${treatmentArtifactPredicate})
    ), chosen AS (
      SELECT id, created_at, kind, ROW_NUMBER() OVER (PARTITION BY id, kind ORDER BY priority DESC) AS rank FROM candidates
    ) SELECT id, created_at, kind FROM chosen WHERE rank = 1
      ORDER BY created_at DESC, id DESC, kind DESC)`,
    [sessionId, Number(displayOnly)],
  );
  return rows.map(row => ({
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    version: 0,
  }));
}

/** Read every page of one conversation with the production reader. */
export async function pagedTimeline(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  sessionId: string,
  displayOnly: boolean,
  limit: number,
) {
  const items: ConversationHistoryCursor[] = [];
  let cursor: ConversationHistoryCursor | undefined;
  do {
    const page = await storage.listTimeline(
      sessionId,
      0,
      cursor,
      limit,
      displayOnly,
    );
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

/** Repeatable pseudo-random numbers, so a failure names its seed. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

/** Save rows whose ids and times collide across every timeline source: one
 * message can have an answer, tool events and an interrupted request, each
 * dated differently, and many rows share one time. */
export async function seedCollidingTimeline(
  database: SqlDatabase,
  sessionId: string,
  seed: number,
) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  await storage.createSession(sessionId, generation);
  const next = numbers(seed);
  const at = () => new Date(Date.UTC(2026, 9, 1, 0, 0, next(12))).toISOString();
  const run = (sql: string, params: (string | number)[]) =>
    database.execute(sql, params);
  for (let index = 0; index < 24; index++) {
    const id = `${sessionId}-${String(next(1000)).padStart(3, '0')}-${index}`;
    const treatment = next(4) === 0;
    const answered = next(4) > 0;
    if (answered)
      await run(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [id, sessionId, at(), treatment ? '{"treatmentContext":{}}' : '{}'],
      );
    if (next(2))
      for (let call = 0; call <= next(3); call++)
        await run(
          "INSERT INTO conversation_tool_events VALUES (?, ?, ?, ?, ?, '{}')",
          [sessionId, id, at(), `run-${index}`, `call-${call}`],
        );
    const request = next(4);
    if (request)
      await run(
        'INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status, local_outcome_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          sessionId,
          Number(next(5) === 0),
          'q',
          at(),
          ...(request === 1
            ? ['interrupted', '{}']
            : ['completed', request === 2 ? '{}' : null]),
        ] as (string | number)[],
      );
    if (!answered && !request && next(2)) {
      await run(
        'INSERT INTO conversation_removed_material_questions VALUES (?, ?, ?, ?, ?)',
        [id, sessionId, generation, at(), 'q'],
      );
      await run('INSERT INTO conversation_deleted_artifacts VALUES (?)', [id]);
    }
    const card = next(2) ? id : `treatment:${id}`;
    if (next(2))
      await run(
        "INSERT INTO conversation_task_cards VALUES (?, ?, ?, 0, '{}')",
        [sessionId, card, at()],
      );
    if (next(3) === 0)
      await run(
        'INSERT INTO conversation_voice_end_markers VALUES (?, ?, ?, 1)',
        [sessionId, card, at()],
      );
    if (next(3) === 0)
      await run(
        "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, ?, ?, 'r')",
        [`photo-reply:${id}`, sessionId, at()],
      );
  }
  return storage;
}
