import {
  ManualHistoryEntrySchema,
  createManualHistoryEntry,
  type ManualHistoryEntry,
} from '@orot/domain';
import {
  SymptomEntrySchema,
  autoLocalConversationMemoryIdPrefix,
  insertManualHistoryEntry,
  isAutoLocalConversationMemoryId,
  isLocalConversationMemoryId,
  localConversationMemoryIdPrefix,
  type SqlExecutor,
  type SqlTransaction,
} from '@orot/storage';
import { chunkStructuredRecord } from '@orot/rag';
import type {
  ConversationChangeCopy,
  ConversationChangeItemSource as Source,
} from './conversationChangeItems';
import { sourceOfNote } from './conversationNoteSources';
import { SqlCipherRagEmbeddingStorage } from './ragEmbeddingStorage';
import { enqueueManualHistoryMemory } from './userStatementMemoryJobs';

export const newId = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const payload = (row: Record<string, unknown> | undefined) =>
  JSON.parse(String(row?.payload_json)) as unknown;

/** Removes the text of these entries from the search index too. */
export async function forgetSearchText(
  tx: SqlTransaction,
  ids: readonly string[],
  symptoms: readonly unknown[] = [],
) {
  const vectors = await SqlCipherRagEmbeddingStorage.forCallerTransaction(tx);
  await vectors.deleteEvidence(
    ids,
    symptoms.map(
      value =>
        chunkStructuredRecord('symptom_entry', SymptomEntrySchema.parse(value))
          .id,
    ),
    tx,
  );
}

export async function linkSource(tx: SqlExecutor, id: string, source: Source) {
  await tx.execute(
    'INSERT INTO conversation_change_sources (entry_id, session_id, request_id) VALUES (?, ?, ?)',
    [id, source.sessionId, source.requestId],
  );
}

/** A new memory or record in the person's own words, linked to its message. */
export async function insertConversationItem(
  tx: SqlExecutor,
  input: {
    readonly item: 'memory' | 'record';
    readonly text: string;
    readonly source: Source;
    readonly at: string;
    /** The person did not ask for it. */
    readonly automatic: boolean;
    /** The entry that this one replaces, for its kind and dates. */
    readonly previous?: ManualHistoryEntry;
  },
): Promise<string> {
  const { item, previous } = input;
  const id =
    (previous
      ? prefixOf(previous.id)
      : item === 'record'
        ? 'conversation-history:'
        : input.automatic
          ? autoLocalConversationMemoryIdPrefix
          : localConversationMemoryIdPrefix) + newId();
  await insertManualHistoryEntry(
    tx,
    createManualHistoryEntry({
      id,
      kind: previous?.kind ?? 'note',
      title:
        previous?.title ??
        (item === 'memory' ? '대화에서 기억한 내용' : '대화에서 남긴 기록'),
      details: input.text,
      // Relative dates stay in the words. They are not turned into a date here.
      effectiveDate: previous?.effectiveDate ?? { status: 'unknown' },
      recordedAt: input.at,
    }),
  );
  await linkSource(tx, id, input.source);
  await enqueueManualHistoryMemory(tx, id);
  return id;
}

export const prefixOf = (id: string) =>
  isAutoLocalConversationMemoryId(id)
    ? autoLocalConversationMemoryIdPrefix
    : isLocalConversationMemoryId(id)
      ? localConversationMemoryIdPrefix
      : 'conversation-history:';

/** Removes a note with all its earlier versions, so none of its text stays. */
export async function takeNote(tx: SqlTransaction, id: string) {
  const { rows } = await tx.execute(
    `SELECT id, payload_json FROM (WITH RECURSIVE versions(id, depth) AS (
         VALUES (?, 0)
         UNION
         SELECT h.supersedes_id, depth + 1 FROM manual_history_entries h
           JOIN versions ON h.id = versions.id WHERE h.supersedes_id IS NOT NULL)
       SELECT e.id, e.payload_json, versions.depth FROM versions
         JOIN manual_history_entries e ON e.id = versions.id
       ORDER BY versions.depth DESC)`,
    [id],
  );
  const versions: ConversationChangeCopy['rows'][number][] = [];
  for (const row of rows) {
    const source = await sourceOfNote(tx, String(row.id));
    versions.push({ payload: payload(row), ...(source && { source }) });
  }
  const last = versions.at(-1);
  if (!last) throw new Error('The item is no longer stored.');
  for (const row of [...rows].reverse())
    await tx.execute('DELETE FROM manual_history_entries WHERE id = ?', [
      String(row.id),
    ]);
  await forgetSearchText(
    tx,
    rows.map(row => String(row.id)),
  );
  return { versions, entry: ManualHistoryEntrySchema.parse(last.payload) };
}
