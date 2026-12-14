import { compareTimestamps } from '@orot/domain';
import type { DailyReportSourceRecord } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { t } from '../../i18n';
import { stableJson } from './evidenceUtils';

type Change = {
  materialComparison?: true;
  focusText?: string;
  focusSourceReferences?: Array<{ source: 'dose_event'; recordId: string }>;
};

/** Recognize one exact observed status contrast, never a missed scheduled
 * occurrence or an adherence change. Use the complete set admitted for this
 * medication; ambiguous simultaneous or later nonfinal records withhold it. */
export function recordedMedicationChange(
  today: readonly LocalHealthEvidenceRecord[],
  history: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
): Change | undefined {
  const current = today.length === 1 ? today[0] : undefined;
  if (current?.kind !== 'dose_event') return;
  const now = current.record;
  if (
    now.eventKind !== 'observed' ||
    now.observationStatus !== 'taken' ||
    now.scheduleType !== 'scheduled' ||
    now.provenance.origin !== 'imported' ||
    now.provenance.source?.system !== 'healthkit' ||
    !now.provenance.source.sourceIdentifier
  )
    return;
  const all = history.flatMap(item =>
    item.kind === 'dose_event' ? [item.record] : [],
  );
  const prior = [...all].sort((a, b) =>
    compareTimestamps(b.effectiveAt, a.effectiveAt),
  )[0];
  if (
    !prior ||
    prior.eventKind !== 'observed' ||
    prior.observationStatus !== 'skipped' ||
    prior.scheduleType !== 'scheduled' ||
    prior.provenance.origin !== 'imported' ||
    prior.medicationDefinitionId !== now.medicationDefinitionId ||
    stableJson(prior.provenance.source) !== stableJson(now.provenance.source) ||
    compareTimestamps(prior.effectiveAt, now.effectiveAt) >= 0 ||
    all.filter(
      item => compareTimestamps(item.effectiveAt, prior.effectiveAt) === 0,
    ).length !== 1
  )
    return;
  const ref = (
    recordId: string,
    expectedTime: string,
    role: 'medication_history' | undefined,
  ) => {
    const matches = sources.filter(
      source => source.source === 'dose_event' && source.recordId === recordId,
    );
    const source = matches[0];
    return matches.length === 1 &&
      source?.contextRole === role &&
      source.occurrence.startInclusive === expectedTime
      ? { source: 'dose_event' as const, recordId }
      : undefined;
  };
  const previous = ref(prior.id, prior.effectiveAt, 'medication_history');
  const observed = ref(now.id, now.effectiveAt, undefined);
  if (!previous || !observed) return;
  return {
    materialComparison: true,
    focusText: t('dailyReport.history.recordedMedicationChange'),
    focusSourceReferences: [previous, observed],
  };
}
