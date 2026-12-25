import type { SqlExecutor } from '@orot/storage';
import { readClosedIn, readClosedToModelUse } from './closedToModelUse';
import {
  CLOSED_PROMPT_TURNS_SQL,
  PROTECTED_PROMPT_CALLS_SQL as calls,
  PROTECTED_PROMPT_DOCUMENT_SQL as document,
  PROTECTED_PROMPT_ELIGIBLE_SQL as eligible,
} from './protectedPromptHistory';
import { treatmentSessionPrefix } from './treatmentSessionIdentity';
import { voiceCallPromptTurns } from './voiceCallPromptTurns';

/** Position of a turn among all turns of the conversation. */
export type CarriedTurnPosition = Readonly<{ createdAt: string; id: string }>;
export type CarriedTurn = CarriedTurnPosition &
  Readonly<{
    sessionId: string;
    question: string;
    answer: string;
    /** A saved voice call. `question` is empty and `answer` holds its text. */
    call?: true;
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

function decode(row: Record<string, unknown>): CarriedTurn | undefined {
  const { id, session_id, created_at, question, answer, caption } = row;
  if (
    typeof id !== 'string' ||
    typeof session_id !== 'string' ||
    typeof created_at !== 'string'
  )
    throw new Error('Eligible conversation turn is unreadable.');
  const position = { id, sessionId: session_id, createdAt: created_at };
  if (typeof caption === 'string') {
    // The parts hold the same text as the saved-caption view. One call is one
    // whole turn here, so it is never read in pieces.
    const text = voiceCallPromptTurns(id, created_at, caption, {
      recorded: true,
      cut: null,
    })
      .turns.map(part => part.answer)
      .join('\n');
    return text
      ? { ...position, question: '', answer: text, call: true }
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
  const closed = JSON.stringify(
    await readClosedIn(
      sql,
      `SELECT a.id FROM (${owner}) o JOIN conversation_artifacts a ON a.session_id=o.id
        WHERE (?1 IS NULL OR (a.created_at, a.id) > (?1, ?2))
          AND (?3 IS NULL OR (a.created_at, a.id) < (?3, ?4))`,
      bounds,
    ),
  );
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}
      SELECT a.id, a.session_id, a.created_at, json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer, ${kinds} AS kinds, NULL AS caption
      FROM owner o JOIN conversation_artifacts a ON a.session_id=o.id WHERE ${eligible}
      UNION ALL SELECT m.id, o.id, m.created_at, NULL, NULL, NULL, c.caption_json FROM ${calls})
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
  const closed = JSON.stringify([...(await readClosedToModelUse(sql, [id]))]);
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}
      SELECT a.id, a.session_id, a.created_at, json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer, ${kinds} AS kinds
      FROM owner o JOIN conversation_artifacts a ON a.session_id=o.id WHERE a.id=? AND ${eligible})`,
    [closed, id],
  );
  return rows[0] ? decode(rows[0]) : undefined;
}
