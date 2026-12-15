import type { DailyReportOutput, DailyReportSourceRecord } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { t } from '../../i18n';

export function dailyReportSymptomClaim(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  mode: 'detail' | 'active' | 'resolved',
): DailyReportOutput['supportedContext'][number] | undefined {
  const symptoms = values.flatMap((item, index) =>
    item.kind === 'symptom_entry' ? [{ record: item.record, index }] : [],
  );
  const active = symptoms.filter(item => item.record.status === 'active');
  const prior = active.filter(
    item => sources[item.index]?.contextRole === 'ongoing_symptom',
  );
  const today = active.filter(item => !prior.includes(item));
  const resolved = symptoms.filter(item => item.record.status === 'resolved');
  const groups = [
    [prior, 'dailyReport.analysis.priorActiveSymptoms'],
    [today, 'dailyReport.analysis.activeSymptoms'],
    [resolved, 'dailySynthesis.resolved'],
  ] as const;
  const selected = groups.slice(
    mode === 'resolved' ? 2 : 0,
    mode === 'active' ? 2 : 3,
  );
  const displayed = selected.flatMap(([rows, key]) => {
    const shown = rows.slice(0, 3);
    if (!shown.length) return [];
    const names = shown.map(item => `‘${item.record.description}’`).join(', ');
    return [
      {
        rows: shown,
        text: t(
          key,
          key === 'dailySynthesis.resolved'
            ? { value0: names }
            : { symptoms: names },
        ),
      },
    ];
  });
  if (!displayed.length) return undefined;
  // Preserve durable detailed lineage; focused text cites only its displayed rows.
  const cited =
    mode === 'detail' ? symptoms : displayed.flatMap(item => item.rows);
  return {
    text: displayed.map(item => item.text).join(' '),
    sourceReferences: cited.map(({ record, index }) => {
      const source = sources[index];
      if (source?.source !== 'symptom_entry' || source.recordId !== record.id)
        throw new Error('Snapshot source mismatch.');
      return { source: source.source, recordId: source.recordId };
    }),
  };
}
