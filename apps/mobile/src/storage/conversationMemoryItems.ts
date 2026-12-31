import type { SqlExecutor } from '@orot/storage';
import { asksToEdit, pointsBack } from '../memory/conversationChangeRequest';
import { saysTheSame } from '../memory/statementMeaning';
import {
  calledDay,
  type ConversationChangeItem,
} from './conversationChangeItems';
import { listKeptMaterial, mentionsKept } from './keptMaterialItems';
import { unusableAgentMemoryIds } from './savedMemorySourceState';
import { listStatementCopies } from './statementCopies';
import { hasStorageTable } from './storageTableExists';

const item = 'memory' as const;

/** Each fact of the copies that earlier versions kept, once, and only when no
 * note says it: the copies of a note follow the note. */
async function earlierStatements(
  tx: SqlExecutor,
  notes: readonly ConversationChangeItem[],
) {
  const found: ConversationChangeItem[] = [];
  // One that AI can still use stands for the fact.
  const copies = [...(await listStatementCopies(tx))].sort(
    (a, b) => Number(a.closed) - Number(b.closed),
  );
  for (const { id, requestId, facts, closed } of copies)
    for (const text of facts)
      if (![...notes, ...found].some(known => saysTheSame(known.text, text)))
        found.push({
          id: facts.length > 1 ? `${id}#${facts.indexOf(text)}` : id,
          item,
          kind: 'statement',
          text,
          sources: [id, requestId],
          closed,
        });
  return found;
}

/** The questions that the person reviewed for an appointment, and the few other
 * memories that they confirmed in earlier versions. */
async function reviews(
  tx: SqlExecutor,
  message: string,
): Promise<ConversationChangeItem[]> {
  if (!(await hasStorageTable(tx, 'agent_memory_records'))) return [];
  const { rows } = await tx.execute(
    `SELECT id, json_extract(record_json, '$.text') AS text, json_extract(record_json, '$.meta.kind') AS kind
     FROM agent_memory_records
     WHERE json_extract(record_json, '$.meta.provenance.reviewState') IN ('human_reviewed', 'user_confirmed')
       AND json_extract(record_json, '$.text') <> '' ORDER BY id`,
  );
  if (!rows.length) return [];
  const closed = await unusableAgentMemoryIds(tx);
  return rows.flatMap((row): ConversationChangeItem[] => {
    const id = String(row.id);
    const text = String(row.text);
    const shared = {
      id,
      item,
      kind: 'review' as const,
      closed: closed.has(id),
    };
    if (row.kind !== 'reviewed_interaction') return [{ ...shared, text }];
    // Its text holds every question, so the kind of thing names it.
    return /질문|검토|question|review/iu.test(message) || pointsBack(message)
      ? [
          {
            ...shared,
            text: '진료 질문',
            title: text,
            alsoCalled: ['검토한 질문', '질문', 'AI', 'questions', 'review'],
          },
        ]
      : [];
  });
}

/** Links that the person kept. Only a request that uses a word for such a thing,
 * or that points back at one, can mean them. */
async function keptMaterial(
  tx: SqlExecutor,
  message: string,
): Promise<ConversationChangeItem[]> {
  if (!asksToEdit(message)) return [];
  const kept = await listKeptMaterial(tx);
  const found: ConversationChangeItem[] = [];
  for (const material of kept) {
    const mentioned = mentionsKept(material, message);
    if (!mentioned && !pointsBack(message)) continue;
    const { id, artifactId, savedAt, title, called } = material;
    const [text = title, ...others] = called;
    found.push({
      id,
      item,
      kind: 'bookmark',
      text,
      title,
      alsoCalled: [
        ...others,
        'AI',
        ...calledDay(savedAt),
        ...(mentioned ? [await questionOf(tx, artifactId)] : []),
      ],
      sources: [artifactId],
      kept: material,
    });
  }
  return found;
}

/** What the person had asked for tells one kept answer from another. */
async function questionOf(tx: SqlExecutor, artifactId: string) {
  const { rows } = await tx.execute(
    "SELECT json_extract(result_json, '$.question') AS question FROM conversation_artifacts WHERE id = ?",
    [artifactId],
  );
  return String(rows[0]?.question ?? '');
}

/** What the memory library lists beside the notes. */
export const listOtherMemories = async (
  tx: SqlExecutor,
  notes: readonly ConversationChangeItem[],
  message: string,
): Promise<ConversationChangeItem[]> => [
  ...(await earlierStatements(tx, notes)),
  ...(await reviews(tx, message)),
  ...(await keptMaterial(tx, message)),
];
