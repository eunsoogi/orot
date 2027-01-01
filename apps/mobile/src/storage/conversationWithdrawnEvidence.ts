import type { SqlExecutor } from '@orot/storage';
import type { ConversationHistoryPresentation } from './conversationArchivePresentationRow';
import { readWithdrawnSources } from './conversationSourceWithdrawals';
import { selectArchivedCitation } from './selectArchivedCitation';
import { conversationSourceRows } from './conversationArtifactSourceRows';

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
 * kept no record IDs) loses its count. Ordinary saved answers retain
 * the original display-only chips and lose only the affected count. Reports
 * retain their separate projection. */
export async function withdrawArchivedEvidence(
  tx: SqlExecutor,
  rows: Map<string, ConversationHistoryPresentation>,
) {
  const withdrawn = await readWithdrawnSources(tx, [...rows.keys()]);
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
  for (const [id, receipts] of withdrawn) {
    const ids = new Set(receipts.map(receipt => receipt.id));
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
    const report = Boolean(
      value?.dailyReport ||
      value?.healthSummary ||
      value?.visitQuestions ||
      value?.possibilityOriginal ||
      value?.entryIntent === 'possibilities',
    );
    const kept = row.savedCitations?.filter(item => {
      if (report)
        return !citationRecordIds(citations[item.ordinal], sources).some(
          recordId => ids.has(recordId),
        );
      const source = value && selectArchivedCitation(value, item.ordinal);
      if (!source) return true;
      const { records } = conversationSourceRows([source]);
      return !records.some(([kind, recordId]) =>
        receipts.some(
          receipt => receipt.kind === kind && receipt.id === recordId,
        ),
      );
    });
    const citationWithdrawn =
      kept !== undefined && kept.length !== row.savedCitations?.length;
    const next: Json = {
      ...row,
      ...(sections ? { dailyReportSections: sections } : {}),
    };
    if (citationWithdrawn) {
      if (report) {
        if (kept.length) next.savedCitations = kept;
        else delete next.savedCitations;
      }
      next.savedCitationSourceCount = 0;
    }
    rows.set(id, next as ConversationHistoryPresentation);
  }
}
