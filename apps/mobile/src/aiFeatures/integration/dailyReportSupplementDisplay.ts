import type {
  DailyReportContext,
  DailyReportOutput,
  DailyReportSourceRecord,
} from '@orot/domain';

type SupplementalRow = DailyReportSourceRecord & {
  readonly source: 'conversation_image' | 'meal';
};

function supplementalRow(row: DailyReportSourceRecord): row is SupplementalRow {
  if (row.source === 'conversation_image')
    return (
      row.revision === 'sent-jpeg-v1' &&
      /^photo-reply:[a-f0-9]{32}#[1-3]$/u.test(row.recordId)
    );
  return row.source === 'meal';
}

/** Only claimed supplemental rows on the exact saved input can open a source.
 * A retained marker is not a core lineage row or model tool grant. */
export function dailyReportSupplementDisplayRows(
  context: Pick<DailyReportContext, 'sourceSnapshot'>,
  report: Pick<DailyReportOutput, 'observations' | 'supportedContext'>,
) {
  const claims = new Map<string, string | null>();
  for (const claim of [...report.observations, ...report.supportedContext]) {
    if (claim.section !== 'history' || claim.sourceReferences.length !== 1)
      continue;
    const ref = claim.sourceReferences[0]!;
    const key = JSON.stringify([ref.source, ref.recordId]);
    if (!claims.has(key)) claims.set(key, claim.text);
    else if (claims.get(key) !== claim.text) claims.set(key, null);
  }
  return context.sourceSnapshot.records.flatMap(record => {
    const text = claims.get(JSON.stringify([record.source, record.recordId]));
    return supplementalRow(record) && text ? [{ record, text }] : [];
  });
}
