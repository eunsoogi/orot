import { unansweredConversationRequest } from './conversationRequestSchema';
import {
  canonicalActivityTime,
  listableConversationSession,
} from './conversationSessionList';
import { newestStart, recordedStart } from './conversationSessionStarts';
import { removedMaterialQuestionCurrent } from './removedMaterialQuestion';
import { treatmentArtifactPredicate } from './treatmentSessionIdentity';

/** What the person removed leaves no entry. The request keeps the link to a
 * removed attachment, so an answer without its row is checked by the same id. */
const removed = (id: string) =>
  `EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = ${id})
   OR EXISTS (SELECT 1 FROM conversation_invalid_parents p WHERE p.id = ${id})
   OR EXISTS (SELECT 1 FROM conversation_request_sources u
     JOIN conversation_request_removed_sources m ON m.id = u.source_id WHERE u.request_id = ${id})`;

type Source = { table: string; kind: 'turn' | 'task'; where: string };
const answers = 'conversation_artifacts';

/** Every stored row that a conversation shows, each exactly once. Tool events
 * are not a source: an event without a question or an answer holds no text for
 * the person. A stopped question is blanked when it is stopped, and an active
 * request becomes interrupted at the next start. */
const sources: readonly Source[] = [
  {
    table: answers,
    kind: 'turn',
    where: `NOT (${removed('x.id')})`,
  },
  {
    table: 'conversation_direct_photo_replies',
    kind: 'turn',
    where: `NOT (${removed('x.id')})
      AND NOT EXISTS (SELECT 1 FROM conversation_artifacts o WHERE o.id = x.id)`,
  },
  {
    table: 'conversation_removed_material_questions',
    kind: 'turn',
    where: `EXISTS (SELECT 1 FROM conversation_removed_material_questions q
      WHERE q.id = x.id AND ${removedMaterialQuestionCurrent})`,
  },
  {
    // These exact terms select the partial index on unanswered requests.
    table: 'conversation_requests',
    kind: 'turn',
    where: `${unansweredConversationRequest('x.')} AND NOT (${removed('x.id')})
      AND NOT EXISTS (SELECT 1 FROM conversation_artifacts o WHERE o.id = x.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_replies o WHERE o.id = x.id)`,
  },
  {
    table: 'conversation_task_cards',
    kind: 'task',
    where: `NOT EXISTS (SELECT 1 FROM conversation_voice_end_markers o WHERE o.session_id = x.session_id AND o.id = x.id)`,
  },
  { table: 'conversation_voice_end_markers', kind: 'task', where: '1' },
];

/** Only such a row has a place in the time order. */
const placed = `(typeof(x.id) = 'text' AND ${canonicalActivityTime('x.created_at')})`;
const retiredAnswer = (id: string) =>
  `EXISTS (SELECT 1 FROM ${answers} a WHERE a.id = ${id} AND ${treatmentArtifactPredicate})`;
const retiredCard = (id: string, sessionId: string) =>
  `(${id} LIKE 'treatment:%' OR EXISTS (SELECT 1 FROM conversation_task_cards k
     WHERE k.session_id = ${sessionId} AND k.id = ${id}
       AND json_extract(CASE WHEN json_valid(k.task_json) THEN k.task_json ELSE '{}' END, '$.kind') = 'treatment'))`;

const conversations = `conversation_artifact_sessions s
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation`;

// ?1-?4 cursor time, id, kind and conversation, ?5 rows this read needs. A
// letter sorts after every canonical time, so no cursor leaves the range open.
const older = (sessionId: string, kind: string) =>
  `x.session_id = ${sessionId} AND x.created_at <= coalesce(?1, 'Z')
   AND (?1 IS NULL OR (x.created_at, x.id, '${kind}', ${sessionId}) < (?1, ?2, ?3, ?4))
   AND ${placed}`;

/** One page of ids, times and kinds across every listed conversation.
 *
 * `reach` finds the newest entry each conversation still has below the cursor,
 * with one lookup per source in an index that already exists. Only the
 * conversations whose newest entry can be on this page are then read, so the
 * number of statements never depends on how many conversations are stored.
 * `current` is the SQL for the id of the conversation that takes messages. */
export const joinedTimelineSql = (
  current: string,
) => `SELECT * FROM (WITH reach AS MATERIALIZED (
    SELECT s.id, s.version, max(${sources
      .map(
        ({ table, kind, where }) =>
          `coalesce((SELECT x.created_at FROM ${table} x WHERE ${older('s.id', kind)} AND ${where}
         ORDER BY x.created_at DESC, x.id DESC LIMIT 1), '')`,
      )
      .join(', ')}) AS newest
    FROM ${conversations} WHERE ${listableConversationSession}
  ), chosen AS (
    SELECT r.id AS session_id, r.version, (SELECT json_group_array(json_array(e.created_at, e.id, e.kind, e.answer)) FROM (${sources
      .map(
        ({ table, kind, where }) =>
          `SELECT * FROM (SELECT x.created_at, x.id, '${kind}' AS kind, ${Number(table === answers)} AS answer FROM ${table} x
         WHERE ${older('r.id', kind)} AND ${where} ORDER BY x.created_at DESC, x.id DESC LIMIT ?5)`,
      )
      .join(' UNION ALL ')}) e) AS entries
    FROM reach r WHERE r.newest <> '' AND r.newest >= coalesce(
      (SELECT newest FROM reach ORDER BY newest DESC LIMIT 1 OFFSET ?5 - 1), '')
  ), page AS (
    SELECT c.session_id, c.version, json_extract(j.value, '$[0]') AS created_at,
      json_extract(j.value, '$[1]') AS id, json_extract(j.value, '$[2]') AS kind,
      json_extract(j.value, '$[3]') AS answer
    FROM chosen c, json_each(c.entries) j
    ORDER BY created_at DESC, id DESC, kind DESC, session_id DESC LIMIT ?5
  ) SELECT p.*,
    CASE p.kind WHEN 'task' THEN ${retiredCard('p.id', 'p.session_id')}
      ELSE ${retiredAnswer('p.id')} END AS retired,
    (SELECT photo_count FROM conversation_direct_photo_replies o WHERE o.id = p.id AND p.kind = 'turn') AS photo_count,
    ${recordedStart('p.session_id', 'p.id')} AS session_start,
    ${newestStart('p.session_id')} AS newest_start,
    ${current} AS current_id
  FROM page p ORDER BY p.created_at DESC, p.id DESC, p.kind DESC, p.session_id DESC)`;

/** Whether a listed conversation holds a shown row that has no place in the
 * time order. Read once, behind the oldest entry. */
export const unplacedTimelineSql = `SELECT ${sources
  .map(
    ({ table, kind, where }) => `EXISTS (SELECT 1 FROM ${conversations}
     JOIN ${table} x ON x.session_id = s.id
     WHERE ${listableConversationSession} AND NOT coalesce(${placed}, 0) AND ${where}
       AND NOT ${kind === 'task' ? retiredCard('x.id', 'x.session_id') : retiredAnswer('x.id')})`,
  )
  .join(' OR ')} AS unplaced`;
