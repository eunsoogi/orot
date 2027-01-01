import type { SqlExecutor, SqlTransaction } from '@orot/storage';
import { statementFacts } from '../memory/statementFacts';
import { namesPart } from '../memory/correctedStatement';
import {
  mayKeep,
  saysTheSame,
  sentencesOf,
  separateFacts,
  withoutSaveRequest,
} from '../memory/statementMeaning';
import { isAboutSomebodyElse } from '../memory/statementPeople';
import { insertConversationItem, newId } from './conversationChangeWrites';
import { unusableAgentMemoryIds } from './savedMemorySourceState';
import { hasStorageTable } from './storageTableExists';
import {
  putBackStoredMemory,
  takeStoredMemory,
  type StoredMemoryCopy,
} from './storedMemoryUndo';

/** Earlier versions of the app also kept whole messages, in the store of the AI
 * search and without the switch. Nothing writes these any more. Those that are
 * there stay, and follow what a conversation does with the same fact. */
type StatementCopy = {
  readonly id: string;
  /** The message that it quotes. */
  readonly requestId: string;
  readonly words: string;
  /** Each thing that the message says. */
  readonly facts: readonly string[];
  /** AI may not use it any more. */
  readonly closed: boolean;
};

const prefix = 'conversation-statement:';

const factsOf = (words: string) =>
  sentencesOf(words).flatMap(sentence => {
    const said = withoutSaveRequest(sentence.trim());
    const proven = statementFacts(said);
    const facts = (proven.length ? proven : separateFacts(said)).map(
      ({ text }) => text,
    );
    return facts.length ? facts : said ? [said] : [];
  });

export async function listStatementCopies(
  tx: SqlExecutor,
): Promise<StatementCopy[]> {
  if (!(await hasStorageTable(tx, 'agent_memory_records'))) return [];
  const { rows } = await tx.execute(
    `SELECT id, json_extract(record_json, '$.text') AS text,
       substr(json_extract(record_json, '$.meta.memoryKey'), ${prefix.length + 1}) AS request_id
     FROM agent_memory_records
     WHERE substr(json_extract(record_json, '$.meta.memoryKey'), 1, ${prefix.length}) = '${prefix}'
     ORDER BY id`,
  );
  if (!rows.length) return [];
  const closed = await unusableAgentMemoryIds(tx);
  return rows.flatMap(row => {
    // The first line says when it was said.
    const text = String(row.text ?? '');
    const words = text.slice(text.indexOf('\n') + 1).trim();
    const id = String(row.id);
    return words
      ? [
          {
            id,
            requestId: String(row.request_id),
            words,
            facts: factsOf(words),
            closed: closed.has(id),
          },
        ]
      : [];
  });
}

/** The earlier copies that a change removed, and the notes that hold what else
 * they said. */
export type StatementCopies = {
  readonly removed: readonly (StoredMemoryCopy & { readonly words: string })[];
  readonly added: readonly string[];
};

export async function noteTexts(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    `SELECT json_extract(e.payload_json, '$.details') AS text FROM manual_history_entries e
     WHERE NOT EXISTS (SELECT 1 FROM manual_history_entries n WHERE n.supersedes_id = e.id)`,
  );
  return rows.map(row => String(row.text));
}

/** Removes the copies that say this fact. A copy can say more than that: the
 * rest is kept in notes, so a removal takes nothing that nobody asked for. */
export async function takeStatementCopies(
  tx: SqlTransaction,
  fact: string,
  /** The messages that the changed item comes from. */
  requestIds: readonly string[],
  at: string,
): Promise<StatementCopies | undefined> {
  const removed: StatementCopies['removed'][number][] = [];
  const added: string[] = [];
  for (const copy of await listStatementCopies(tx)) {
    const rest = copy.facts.filter(
      text =>
        !saysTheSame(text, fact) &&
        !(requestIds.includes(copy.requestId) && namesPart(text, fact)),
    );
    if (rest.length === copy.facts.length) continue;
    removed.push({
      ...(await takeStoredMemory(tx, copy.id)),
      words: copy.words,
    });
    const source = await sourceOf(tx, copy.requestId);
    for (const text of rest) {
      const known = await noteTexts(tx);
      if (
        mayKeep(text) &&
        !isAboutSomebodyElse([text]) &&
        !known.some(other => saysTheSame(other, text))
      )
        added.push(
          await insertConversationItem(tx, {
            item: 'memory',
            text,
            source,
            at,
            automatic: true,
          }),
        );
    }
  }
  return removed.length ? { removed, added } : undefined;
}

async function sourceOf(tx: SqlExecutor, requestId: string) {
  const { rows } = await tx.execute(
    'SELECT session_id FROM conversation_artifacts WHERE id = ?',
    [requestId],
  );
  // Without its conversation, AI may not use the note either.
  return { requestId, sessionId: String(rows[0]?.session_id ?? '') };
}

/** Brings the copies back. One whose message is gone returns as a note. */
export async function putBackStatementCopies(
  tx: SqlTransaction,
  { removed }: StatementCopies,
  at: string,
) {
  for (const { words, ...copy } of removed)
    if (!(await putBackStoredMemory(tx, copy, newId())))
      await insertConversationItem(tx, {
        item: 'memory',
        text: words,
        source: { requestId: '', sessionId: '' },
        at,
        automatic: true,
      });
}
