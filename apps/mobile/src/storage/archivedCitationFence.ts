import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import type { SavedRecordSummarySource } from '../diseaseHypotheses/savedSummaries';
import { openedAsUsed } from '../aiFeatures/integration/openedAsUsed';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { readWithdrawnSources } from './conversationSourceWithdrawals';
import type { selectArchivedCitation } from './selectArchivedCitation';

export type ArchivedRecordState =
  'withdrawn' | 'withdrawn-absent' | 'missing' | 'unavailable';

/** A model reader can filter an extant Visit question or memory. Only a
 * physical absence from the selected original's owning table proves removal
 * when no current typed deletion marker can identify it. Read IDs, not data. */
async function archivedRecordAbsent(
  tx: SqlExecutor,
  records: SavedRecordSummarySource['records'],
) {
  const groups = new Map<string, string[]>();
  for (const record of records) {
    const { kind, id } = record;
    const table =
      kind === 'reviewed_memory'
        ? 'agent_memory_records'
        : kind === 'manual_history'
          ? 'manual_history_entries'
          : kind === 'meal_record'
            ? 'meal_entries'
            : STORAGE_TABLES[kind]?.table;
    if (!table) continue;
    const ids = groups.get(table) ?? [];
    ids.push(id);
    groups.set(table, ids);
  }
  for (const [table, ids] of groups) {
    try {
      const absent = await tx.execute(
        `SELECT 1 FROM json_each(?) wanted WHERE NOT EXISTS (
           SELECT 1 FROM ${table} r WHERE r.id = wanted.value
         ) LIMIT 1`,
        [JSON.stringify(ids)],
      );
      if (absent.rows.length) return true;
    } catch {
      // An unavailable table is not proof that an original row was removed.
    }
  }
  return false;
}

/** A saved report outlives a deleted record, and its link opens the record as
 * it is now. So a removed one must reach that read, which reports it missing,
 * instead of failing the lookup. The same holds for a record that an answer
 * opens by its identity. Every other link keeps the removal fence. */
export async function assertArchivedCitationOpens(
  tx: SqlExecutor,
  source: NonNullable<ReturnType<typeof selectArchivedCitation>>,
  inSummary: boolean,
  artifactId: string,
): Promise<ArchivedRecordState | undefined> {
  const savedReport =
    inSummary ||
    ('savedReportDisplay' in source && source.savedReportDisplay === true);
  if (
    savedReport &&
    !('kind' in source && source.kind === 'health_context_period') &&
    'records' in source &&
    source.records.length
  )
    return;
  if (openedAsUsed(source)) return;
  const ordinaryRecord =
    !savedReport &&
    'records' in source &&
    source.records.length > 0 &&
    (source.reference.sourceKind === 'personal_record' ||
      source.reference.sourceKind === 'reviewed_memory');
  if (!ordinaryRecord) {
    await assertConversationSourcesNotRemoved(tx, { sources: [source] });
    return;
  }
  const receipts =
    (await readWithdrawnSources(tx, [artifactId])).get(artifactId) ?? [];
  const exact = source.records.some(record =>
    receipts.some(
      receipt => receipt.kind === record.kind && receipt.id === record.id,
    ),
  );
  try {
    await assertConversationSourcesNotRemoved(tx, { sources: [source] });
  } catch (error) {
    if (!(error instanceof RetainedSourceInvalidError)) throw error;
    // Keep the removal fence. A current, exact typed tombstone proves a
    // removal; a legacy/global marker cannot identify the affected record.
    const marked = await tx.execute(
      `SELECT 1 FROM json_each(?) r JOIN typed_deletion_markers t
       ON t.source_id = json_extract(r.value, '$.id') AND t.kind = json_extract(r.value, '$.kind')
       WHERE NOT EXISTS (SELECT 1 FROM typed_deletion_markers unresolved
         WHERE unresolved.marker_table=t.marker_table AND unresolved.source_id=t.source_id AND unresolved.kind='*')
       AND ((t.marker_table = 'source_deletion_tombstones' AND EXISTS (
         SELECT 1 FROM source_deletion_tombstones m WHERE m.source_id = t.source_id
       )) OR (t.marker_table = 'agent_memory_removed_sources' AND EXISTS (
         SELECT 1 FROM agent_memory_removed_sources m WHERE m.source_id = t.source_id
       ))) LIMIT 1`,
      [JSON.stringify(source.records)],
    );
    return marked.rows.length ||
      (await archivedRecordAbsent(tx, source.records))
      ? 'missing'
      : 'unavailable';
  }
  if (exact)
    return (await archivedRecordAbsent(tx, source.records))
      ? 'withdrawn-absent'
      : 'withdrawn';
}
