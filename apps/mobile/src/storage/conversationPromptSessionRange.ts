import type { SqlExecutor } from '@orot/storage';
import { PROMPT_CHECKPOINT_TABLE as table } from './conversationPromptCheckpointSchema';
import { promptCheckpointReadSql } from './conversationPromptRoute';
import {
  parsePromptPrefixEntries,
  type PromptPrefixEntry,
} from './conversationPromptTurns';
import { inSessionOf } from './conversationSessionStarts';

/** Whether the first covered turn belongs to another session of the conversation. */
export async function coversAnotherSession(
  tx: SqlExecutor,
  sessionId: string,
  entries: readonly PromptPrefixEntry[] | undefined,
  requestId?: string,
) {
  if (!entries?.[0]) return false;
  const { rows } = await tx.execute(
    `SELECT ${inSessionOf('?1', '?2', '?3')} AS same`,
    [sessionId, entries[0].id, requestId ?? null],
  );
  return rows[0]?.same !== 1;
}

/** The one slot of a route goes to the session that needs a summary now. */
export async function releasePromptSlot(
  tx: SqlExecutor,
  input: Readonly<{ sessionId: string; routeKey: string }>,
) {
  const key = [input.sessionId, input.routeKey];
  const row = (await tx.execute(promptCheckpointReadSql, key)).rows[0];
  const entries = parsePromptPrefixEntries(row?.covered_json);
  if (await coversAnotherSession(tx, input.sessionId, entries))
    await tx.execute(
      `DELETE FROM ${table} WHERE session_id=? AND route_key=?`,
      key,
    );
}
