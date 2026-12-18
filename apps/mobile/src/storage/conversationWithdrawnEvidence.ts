import type { SqlExecutor } from '@orot/storage';
import type { ConversationHistoryPresentation } from './conversationArchivePresentationRow';
import { readWithdrawnSourceIds } from './conversationSourceWithdrawals';

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;

/** Record IDs behind one stored citation: its source and evidence IDs and
 * the records of the stored source with the same reference. */
export function citationRecordIds(
  citation: unknown,
  sources: readonly unknown[],
): readonly string[] {
  const reference = object(citation);
  if (!reference) return [];
  const ids = [reference.sourceId, reference.evidenceId];
  for (const candidate of sources) {
    const source = object(candidate);
    const bound = object(source?.reference);
    if (
      bound?.sourceId !== reference.sourceId ||
      bound?.evidenceId !== reference.evidenceId
    )
      continue;
    if (Array.isArray(source?.records))
      for (const record of source.records) ids.push(object(record)?.id);
  }
  return ids.filter((id): id is string => typeof id === 'string');
}

/** Display-only: an archived answer whose directly cited source was deleted
 * or changed after it was saved stays as saved, and only the evidence that
 * cited the source is withdrawn. A Daily Summary section that cited it (or
 * kept no record IDs) loses its count; a withdrawn citation leaves the
 * answer's citations, and the citation count is withdrawn. */
export async function withdrawArchivedEvidence(
  tx: SqlExecutor,
  rows: Map<string, ConversationHistoryPresentation>,
) {
  const withdrawn = await readWithdrawnSourceIds(tx, [...rows.keys()]);
  if (!withdrawn.size) return;
  const { rows: stored } = await tx.execute(
    'SELECT id, result_json FROM conversation_artifacts WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify([...withdrawn.keys()])],
  );
  const values = new Map<string, Json | undefined>();
  for (const row of stored)
    if (typeof row.id === 'string' && typeof row.result_json === 'string')
      try {
        values.set(row.id, object(JSON.parse(row.result_json)));
      } catch {
        values.set(row.id, undefined);
      }
  for (const [id, ids] of withdrawn) {
    const row = rows.get(id);
    if (!row || (row.status !== 'complete' && row.status !== 'partial'))
      continue;
    const sections = row.dailyReportSections?.map(section =>
      section.evidenceCount &&
      (!section.sourceRecordIds ||
        section.sourceRecordIds.some(recordId => ids.has(recordId)))
        ? {
            title: section.title,
            ...(section.list ? { list: section.list } : {}),
            ...(section.localParagraph
              ? { localParagraph: section.localParagraph }
              : {}),
            ...(section.localOnly ? { localOnly: section.localOnly } : {}),
          }
        : section,
    );
    const value = values.get(id);
    const citations = Array.isArray(value?.citations) ? value.citations : [];
    const sources = Array.isArray(value?.sources) ? value.sources : [];
    const kept = row.savedCitations?.filter(
      item =>
        !citationRecordIds(citations[item.ordinal], sources).some(recordId =>
          ids.has(recordId),
        ),
    );
    const citationWithdrawn =
      kept !== undefined && kept.length !== row.savedCitations?.length;
    const next: Json = {
      ...row,
      ...(sections ? { dailyReportSections: sections } : {}),
    };
    if (citationWithdrawn) {
      if (kept.length) next.savedCitations = kept;
      else delete next.savedCitations;
      next.savedCitationSourceCount = 0;
    }
    rows.set(id, next as ConversationHistoryPresentation);
  }
}
