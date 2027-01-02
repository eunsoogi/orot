import {
  STORAGE_TABLES,
  recordMarkedDeleted,
  type SqlExecutor,
} from '@orot/storage';
import {
  asksToEdit,
  isAbout,
  kindInRequest,
  type FixedKind,
} from '../memory/conversationChangeRequest';
import {
  matchTarget,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import type { ConversationChangeSource } from './conversationChangeSources';
import { shownInConversation } from './conversationChangeShown';
import { hasStorageTable } from './storageTableExists';

/** Something that a conversation can show but not change: a recording and an
 * imported document are files, and Apple Health owns its own data. */
export type FixedItem = {
  readonly reason: FixedKind;
  /** The recording or the document, when the conversation tells which one. */
  readonly id?: string;
};

const sourceKinds = {
  recording: 'audio_recording',
  document: 'medical_document',
} as const;
const { table: sources } = STORAGE_TABLES.source_record;

async function listSources(tx: SqlExecutor, kind: keyof typeof sourceKinds) {
  if (!(await hasStorageTable(tx, sources))) return [];
  const { rows } = await tx.execute(
    `SELECT s.id, json_extract(s.payload_json, '$.title') AS title FROM ${sources} s
     WHERE json_extract(s.payload_json, '$.sourceKind') = ?
       AND NOT (${recordMarkedDeleted('s.id', "'source_record'")})`,
    [sourceKinds[kind]],
  );
  return rows.map(({ id, title }) => ({
    id: String(id),
    text: typeof title === 'string' ? title : '',
  }));
}

/** What the item that a lookup returned is, if a conversation cannot change it. */
async function kindOfEvidence(
  tx: SqlExecutor,
  ids: readonly string[],
): Promise<FixedKind | undefined> {
  if (!ids.length) return undefined;
  const stored = JSON.stringify(ids);
  for (const { table } of Object.values(STORAGE_TABLES)) {
    if (!(await hasStorageTable(tx, table))) continue;
    const { rows } = await tx.execute(
      `SELECT json_extract(payload_json, '$.sourceKind') AS kind,
         json_extract(payload_json, '$.provenance.source.system') AS system
       FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`,
      [stored],
    );
    if (rows.some(({ system }) => system === 'healthkit')) return 'health';
    for (const kind of ['recording', 'document'] as const)
      if (rows.some(row => row.kind === sourceKinds[kind])) return kind;
  }
  return undefined;
}

/** The item of a request that a conversation cannot carry out. The person asks
 * for it in this message, so words of a document or of an answer never do. */
export async function fixedItem(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  { fixed, target }: ProposedConversationChange,
): Promise<FixedItem | undefined> {
  if (!asksToEdit(source.question)) return undefined;
  const ids = target?.evidence?.ids ?? [];
  const reason =
    fixed ??
    target?.evidence?.fixed ??
    (await kindOfEvidence(tx, ids)) ??
    kindInRequest(source.question);
  if (!reason) return undefined;
  if (reason === 'health') return { reason };
  const items = await listSources(tx, reason);
  const matched = matchTarget(items, target);
  const shown = await shownInConversation(tx, source);
  const only = (found: typeof items) =>
    found.length === 1 ? found[0] : undefined;
  const item =
    (typeof matched === 'object' ? matched : undefined) ??
    only(items.filter(it => isAbout(source.question, it, items) === 'named')) ??
    only(items.filter(it => shown.has(it.id))) ??
    only(items);
  return { reason, ...(item && { id: item.id }) };
}
