import { dailyReportGuidance } from './dailyReportGuidance';
import { dailyReportSynthesis } from './dailyReportSynthesis';
import type { DailyReportOutput, DailyReportSourceRecord } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { t } from '../../i18n';

/** Interpret explicit statuses together, not inferred causes or clinical adherence.
 * All claims stay bound to the immutable snapshot and its deletion lineage. */
export function dailyReportActionCandidates(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
): Array<
  DailyReportOutput['supportedContext'][number] & {
    role: 'exception' | 'routine' | 'follow_up';
    /** A visit reminder not tied to a recorded symptom: kept in the detail
     * section, but not a next-day action on the primary card. */
    scheduleOnly?: true;
    focusText?: string;
    followUpText?: string;
  }
> {
  if (!values.length) return [];
  const claim = (text: string, indexes: number[]) => ({
    text,
    sourceReferences: indexes.map(index => {
      const source = sources[index];
      if (
        !source ||
        source.source !== values[index]?.kind ||
        source.recordId !== values[index]?.record.id
      )
        throw new Error('Snapshot source mismatch.');
      return { source: source.source, recordId: source.recordId };
    }),
  });
  // Reminder delivery and snoozing remain source facts but are not dose
  // outcomes for an exception, follow-up, or appointment-linked claim.
  const doses = values.flatMap((item, index) =>
    item.kind === 'dose_event' &&
    !(
      item.record.eventKind === 'observed' &&
      (item.record.observationStatus === 'notification_not_sent' ||
        item.record.observationStatus === 'snoozed')
    )
      ? [{ record: item.record, index }]
      : [],
  );
  const result: ReturnType<typeof dailyReportActionCandidates> = [];
  const missed = doses.filter(
    ({ record }) =>
      record.eventKind === 'missed' ||
      (record.eventKind === 'observed' &&
        record.observationStatus === 'skipped'),
  );
  const taken = doses.filter(
    ({ record }) =>
      ['taken', 'administered'].includes(record.eventKind) ||
      (record.eventKind === 'observed' && record.observationStatus === 'taken'),
  );
  const unknown = doses.filter(
    item => !missed.includes(item) && !taken.includes(item),
  );
  for (const [items, key] of [
    [missed, 'dailyReport.context.doseMissed'],
    [taken, 'dailyReport.context.doseTaken'],
    [unknown, 'dailyReport.context.doseUnknown'],
  ] as const) {
    if (items.length) {
      const doseIds = new Set(items.map(item => item.record.id));
      const linked = values.flatMap((item, index) => {
        if (!sources[index]?.supportingRecordFor?.some(id => doseIds.has(id)))
          return [];
        if (item.kind === 'medication_definition')
          return [{ index, name: item.record.displayText }];
        if (item.kind === 'medication_assertion')
          return [{ index, name: item.record.medicationName }];
        return [];
      });
      const text = linked.length
        ? t('dailyReport.medication.namedAction', {
            names: [...new Set(linked.map(item => item.name))].join(', '),
            text: t(key),
          })
        : t(key);
      result.push({
        ...claim(text, [
          ...items.map(item => item.index),
          ...linked.map(item => item.index),
        ]),
        role: key === 'dailyReport.context.doseTaken' ? 'routine' : 'exception',
        // Recording each dose promptly is safe for missed and unconfirmed
        // statuses alike; it never suggests extra intake or a dose change.
        ...(key === 'dailyReport.context.doseTaken'
          ? {}
          : { followUpText: t('dailyReport.tomorrow.doseRecord') }),
        // Mixed dose statuses can share one short takeaway without turning an
        // unconfirmed dose into a recorded miss. Keep reviewed guidance intact.
        ...(key === 'dailyReport.context.doseMissed'
          ? { focusText: t('dailyReport.context.doseMissedFocus') }
          : key === 'dailyReport.context.doseUnknown'
            ? { focusText: t('dailyReport.context.doseUnknownFocus') }
            : {}),
      });
    }
  }
  const visits = values.flatMap((item, index) =>
    item.kind === 'appointment' && item.record.status !== 'cancelled'
      ? [{ record: item.record, index }]
      : [],
  );
  const symptoms = values.flatMap((item, index) =>
    item.kind === 'symptom_entry' && item.record.status === 'active'
      ? [index]
      : [],
  );
  // Recorded-active symptoms deserve a next step even without an admitted visit.
  // Do not turn missing appointments into proof there is no care plan, or an old
  // active flag into a current assessment. Existing visit advice avoids duplication.
  if (symptoms.length && !visits.length) {
    result.push({
      ...claim(t('dailyReport.context.symptomFollowUp'), symptoms),
      role: 'follow_up',
    });
  }
  if (visits.length) {
    const key = symptoms.length
      ? 'dailyReport.context.visitSymptoms'
      : doses.length
        ? 'dailyReport.context.visitMedication'
        : visits.every(item => item.record.status === 'completed')
          ? 'dailyReport.context.visitCompleted'
          : 'dailyReport.context.visitOnly';
    result.push({
      ...claim(t(key), [
        ...visits.map(item => item.index),
        ...symptoms,
        ...doses.map(item => item.index),
      ]),
      role:
        symptoms.length ||
        missed.length ||
        unknown.length ||
        visits.some(item => item.record.status !== 'completed')
          ? 'follow_up'
          : 'routine',
      ...(key !== 'dailyReport.context.visitSymptoms' && {
        scheduleOnly: true as const,
      }),
    });
  }
  return result;
}

export function dailyReportActions(
  ...args: Parameters<typeof dailyReportActionCandidates>
): DailyReportOutput['supportedContext'] {
  return dailyReportActionCandidates(...args).map(
    ({ text, sourceReferences }) => ({ text, sourceReferences }),
  );
}

/** Keep urgent guidance first, then observed patterns and cross-domain actions. */
export function dailyReportInsights(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  selected: readonly number[],
): DailyReportOutput['supportedContext'] {
  return [
    ...dailyReportGuidance(values, sources),
    ...dailyReportSynthesis(values, sources, selected),
    ...dailyReportActions(values, sources),
  ];
}
