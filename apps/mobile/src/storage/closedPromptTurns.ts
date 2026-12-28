import type { SqlExecutor } from '@orot/storage';
import { readClosedAnswers } from './closedToModelUse';
import { SESSION_VOICE_DELIVERIES_SQL } from './voiceCallLineage';

export const CLOSED_PROMPT_TURNS_SQL =
  'closed(id) AS MATERIALIZED (SELECT value FROM json_each(?))';
/** The answer has a mark of its own, so the screen says that it is left out. */
export const MARKED_PROMPT_TURNS_SQL =
  'marked(id) AS MATERIALIZED (SELECT value FROM json_each(?))';

/** Both lists of one Conversation, as the bindings of the two tables above. */
export const closedPromptTurns = async (
  sql: SqlExecutor,
  sessionId: string,
) => {
  const { closed, marked } = await readClosedAnswers(
    sql,
    `SELECT id FROM conversation_artifacts WHERE session_id = ?
        UNION ALL ${SESSION_VOICE_DELIVERIES_SQL}`,
    [sessionId, sessionId],
  );
  return { closed: JSON.stringify(closed), marked: JSON.stringify(marked) };
};
