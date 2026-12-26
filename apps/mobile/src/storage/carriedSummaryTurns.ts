import type { SqlExecutor, SqlResult, SqlValue } from '@orot/storage';
import { readRestingOnMarked } from './carriedSummaryMarkedRecords';
import { readClosedIn } from './closedToModelUse';
import {
  CLOSED_PROMPT_TURNS_SQL,
  PROTECTED_PROMPT_CALLS_SQL as calls,
  PROTECTED_PROMPT_DOCUMENT_SQL as document,
  PROTECTED_PROMPT_ELIGIBLE_SQL as eligible,
} from './protectedPromptHistory';
import { treatmentSessionPrefix } from './treatmentSessionIdentity';
import { VOICE_CALL_READING_SQL } from './voiceCallLineage';
import { voiceCallPromptRow } from './voiceCallPromptTurns';

/** Position of a turn among all turns of the conversation. */
export type CarriedTurnPosition = Readonly<{ createdAt: string; id: string }>;
export type CarriedTurn = CarriedTurnPosition &
  Readonly<{
    sessionId: string;
    question: string;
    answer: string;
    /** A saved voice call. `question` is empty and `answer` holds the text that
     * a model may read of it. This says how far that goes: the end of the ID of
     * the last part that was read (see `VoiceCallPromptTurn`). */
    call?: string;
    dailyReport?: true;
    entryIntent?: unknown;
    possibilityConversationOnly?: true;
    healthPattern?: unknown;
    visitQuestions?: unknown;
  }>;

const PAGE = 100;

/** Every session the person can still open. A change of model starts a new
 * stored session, but it is the same conversation to the person. */
const owner = `SELECT s.id FROM conversation_artifact_sessions s
 JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
 WHERE s.hidden=0 AND substr(s.id, 1, ${treatmentSessionPrefix.length}) <> '${treatmentSessionPrefix}'
 AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=s.id)`;
const kinds = `json_object('dailyReport', json_type(${document}, '$.dailyReport'),
 'entryIntent', json_extract(${document}, '$.entryIntent'),
 'possibilityConversationOnly', json_type(${document}, '$.possibilityConversationOnly'),
 'healthPattern', json_extract(${document}, '$.healthPattern'),
 'visitQuestions', json_extract(${document}, '$.visitQuestions'))`;

/** One saved call of the owner `o`, with how much of it a model may read. */
const callColumns = `m.id, o.id AS session_id, m.created_at, NULL AS question, NULL AS answer,
 NULL AS kinds, c.caption_json, ${VOICE_CALL_READING_SQL}`;

function decode(row: SqlResult['rows'][number]): CarriedTurn | undefined {
  const { id, session_id, created_at, question, answer } = row;
  if (
    typeof id !== 'string' ||
    typeof session_id !== 'string' ||
    typeof created_at !== 'string'
  )
    throw new Error('Eligible conversation turn is unreadable.');
  const position = { id, sessionId: session_id, createdAt: created_at };
  const call = voiceCallPromptRow(row);
  if (call) {
    // The parts hold what Conversation may read of the call. One call is one
    // whole turn here, so it is never read in pieces.
    const last = call.turns.at(-1);
    return last
      ? {
          ...position,
          question: '',
          answer: call.turns.map(part => part.answer).join('\n'),
          call: last.id.slice(id.length),
        }
      : undefined;
  }
  if (typeof question !== 'string' || typeof answer !== 'string')
    throw new Error('Eligible conversation turn is unreadable.');
  const kind = JSON.parse(String(row.kinds));
  return {
    ...position,
    question,
    answer,
    ...(kind.dailyReport ? { dailyReport: true as const } : {}),
    ...(kind.possibilityConversationOnly
      ? { possibilityConversationOnly: true as const }
      : {}),
    entryIntent: kind.entryIntent,
    healthPattern: kind.healthPattern,
    visitQuestions: kind.visitQuestions,
  };
}

/** The results that no summary is written from: they are closed to models, or
 * rest on a record that is marked as deleted. */
const closedToSummary = async (
  sql: SqlExecutor,
  roots: string,
  bindings: SqlValue[],
) =>
  JSON.stringify([
    ...(await readClosedIn(sql, roots, bindings)),
    ...(await readRestingOnMarked(sql, roots, bindings)),
  ]);

/** One page of the turns that Conversation may reuse today, newest first,
 * after `after` and before `before`. `next` is the place of the page's last
 * row, or undefined at the end. */
export async function readCarriedTurnPage(
  sql: SqlExecutor,
  after: CarriedTurnPosition | undefined,
  before: CarriedTurnPosition | undefined,
) {
  const bounds = [
    after?.createdAt ?? null,
    after?.id ?? null,
    before?.createdAt ?? null,
    before?.id ?? null,
  ];
  const inside = (row: string) =>
    `(?1 IS NULL OR (${row}.created_at, ${row}.id) > (?1, ?2))
          AND (?3 IS NULL OR (${row}.created_at, ${row}.id) < (?3, ?4))`;
  const closed = await closedToSummary(
    sql,
    `SELECT a.id FROM (${owner}) o JOIN conversation_artifacts a ON a.session_id=o.id
        WHERE ${inside('a')}
        UNION ALL SELECT d.id FROM (${owner}) o JOIN conversation_voice_end_markers m ON m.session_id=o.id
        JOIN conversation_voice_deliveries d ON d.marker_id=m.id WHERE ${inside('m')}`,
    bounds,
  );
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}
      SELECT a.id, a.session_id, a.created_at, json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer, ${kinds} AS kinds,
        NULL AS caption_json, NULL AS recorded, NULL AS cut
      FROM owner o JOIN conversation_artifacts a ON a.session_id=o.id WHERE ${eligible}
      UNION ALL SELECT ${callColumns} FROM ${calls})
     WHERE (?2 IS NULL OR (created_at, id) > (?2, ?3)) AND (?4 IS NULL OR (created_at, id) < (?4, ?5))
     ORDER BY created_at DESC, id DESC LIMIT ${PAGE}`,
    [closed, ...bounds],
  );
  const last = rows.length === PAGE ? rows[PAGE - 1] : undefined;
  return {
    turns: rows.flatMap(row => decode(row) ?? []),
    ...(last
      ? { next: { createdAt: String(last.created_at), id: String(last.id) } }
      : {}),
  };
}

/** One turn that Conversation may reuse today, or undefined. */
export async function readCarriedTurn(sql: SqlExecutor, id: string) {
  const closed = await closedToSummary(sql, 'SELECT ?', [id]);
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}
      SELECT a.id, a.session_id, a.created_at, json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer, ${kinds} AS kinds
      FROM owner o JOIN conversation_artifacts a ON a.session_id=o.id WHERE a.id=? AND ${eligible})`,
    [closed, id],
  );
  return rows[0] ? decode(rows[0]) : undefined;
}

/** One saved call as Conversation may read it today, or undefined. */
export async function readCarriedCall(sql: SqlExecutor, id: string) {
  const closed = await closedToSummary(
    sql,
    'SELECT id FROM conversation_voice_deliveries WHERE marker_id = ?',
    [id],
  );
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}
      SELECT ${callColumns} FROM ${calls} WHERE m.id=?)`,
    [closed, id],
  );
  return rows[0] ? decode(rows[0]) : undefined;
}
