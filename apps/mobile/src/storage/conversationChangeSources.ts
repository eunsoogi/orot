import type { SqlExecutor } from '@orot/storage';
import type { ConversationChangeBatch } from './conversationChangeBatch';

/** Where a change comes from: a stored message, or a call that is still open. */
export type ConversationChangeSource = {
  readonly requestId: string;
  readonly sessionId: string;
  readonly question: string;
  /** Everything the person said on the call, oldest first. */
  readonly call?: {
    readonly sessionVersion: number;
    readonly lines: readonly string[];
    readonly batch?: ConversationChangeBatch;
    readonly prior?: { readonly answer: string; readonly wrote: () => boolean };
    /** The call still owns this change. */
    readonly current: () => boolean;
  };
};

/** The message that holds the words of a proposal, and those words in it. */
export type ConversationChangeOrigin = ConversationChangeSource & {
  readonly from: string;
};

/** Finds words in a message and gives them as the message has them. A model may
 * space or punctuate them otherwise, and it hears a call instead of reading it. */
export function wordsInMessage(message: string, from: string): string {
  if (!from) return '';
  if (message.includes(from)) return from;
  const letters = (text: string) => {
    const at: number[] = [];
    let plain = '';
    for (const { 0: letter, index } of text.matchAll(/[\p{L}\p{N}%]/gu)) {
      const same = letter.normalize('NFKC').toLowerCase();
      for (let unit = 0; unit < same.length; unit++) at.push(index);
      plain += same;
    }
    return { plain, at };
  };
  const wanted = letters(from).plain;
  const found = letters(message);
  const start = wanted ? found.plain.indexOf(wanted) : -1;
  if (start < 0) return '';
  const last = found.at[start + wanted.length - 1]!;
  return message.slice(found.at[start]!, last + 1);
}

/** The messages of the person that hold these words: this one or this call, then
 * an earlier one of this conversation, then the latest of the other readable
 * ones. What an AI answer or a tool result says is never found here. */
export async function findChangeOrigins(
  sql: SqlExecutor,
  source: ConversationChangeSource,
  from: string,
): Promise<readonly ConversationChangeOrigin[]> {
  if (!from) return [];
  const said = source.call?.lines ?? [source.question];
  const here = [...said].reverse().flatMap(question => {
    const words = wordsInMessage(question, from);
    return words ? [{ ...source, question, from: words }] : [];
  });
  if (here.length) return here;
  const { rows } = await sql.execute(
    `SELECT a.id, a.session_id, json_extract(a.result_json, '$.question') AS question
     FROM conversation_artifacts a
     JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
     WHERE json_type(a.result_json, '$.submittedInput') IS NULL
       AND instr(json_extract(a.result_json, '$.question'), ?1) > 0
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)
     ORDER BY (a.session_id = ?2) DESC, a.created_at DESC, a.id DESC LIMIT 20`,
    [from, source.sessionId],
  );
  return rows.map(row => ({
    requestId: String(row.id),
    sessionId: String(row.session_id),
    question: String(row.question),
    from,
  }));
}

/** The exact call conversation can disappear while an outcome waits for unlock. */
export async function requireStoredCallSession(
  tx: SqlExecutor,
  sessionId: string,
  version: number,
) {
  const { rows } = await tx.execute(
    'SELECT 1 FROM conversation_artifact_sessions WHERE id = ? AND version = ? AND hidden = 0',
    [sessionId, version],
  );
  if (!rows.length)
    throw new Error('The call conversation is no longer stored.');
}

/** The answer may have been removed, or its conversation deleted, meanwhile. */
export async function requireStoredSource(
  tx: SqlExecutor,
  { requestId, sessionId, question, call }: ConversationChangeSource,
) {
  if (call) return requireStoredCallSession(tx, sessionId, call.sessionVersion);
  const { rows } = await tx.execute(
    `SELECT 1 FROM conversation_artifacts a
         JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
         WHERE a.id = ? AND a.session_id = ?
           AND json_extract(a.result_json, '$.question') = ?`,
    [requestId, sessionId, question],
  );
  if (!rows.length) throw new Error('The message is no longer stored.');
}

/** A call can end, or lose the request, while its change waits for the store.
 * Then nothing is stored any more, but the conversation still says so. */
export const callLost = ({ call }: ConversationChangeSource) =>
  call?.current() === false;
