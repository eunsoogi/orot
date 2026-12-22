import { compareTimestamps } from '@orot/domain';
import type { DailyReportSourceRecord } from '@orot/domain';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { t } from '../../i18n';
import { civilTimeFormatter } from '../../i18n/civilTime';

/** Confirm both endpoint offsets where the runtime can report them. Equality is
 * a conservative screen, not proof about intermediate zone transitions. */
function matchingEndpointOffsets(start: Date, end: Date, timeZone: string) {
  try {
    const format = civilTimeFormatter('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
    });
    const offset = (value: Date) =>
      format.formatToParts(value).find(part => part.type === 'timeZoneName')
        ?.value;
    const first = offset(start);
    return (
      Boolean(first && /^(?:GMT|GMT[+-][0-9]{2}:[0-9]{2})$/.test(first)) &&
      first === offset(end)
    );
  } catch {
    return false;
  }
}

/** Describe one exact HealthKit interval only. Never trim a boundary-crossing
 * count, aggregate overlapping devices or present partial coverage as a total. */
export function measuredDailyStepInterval(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  calendar: DailyReportCalendarWindow,
) {
  const matches = values.flatMap((value, index) =>
    value.kind === 'health_observation' &&
    value.record.concept.toLowerCase() === 'step_count'
      ? [{ record: value.record, source: sources[index] }]
      : [],
  );
  if (matches.length !== 1 || !calendar.dataWindow) return;
  const { record, source } = matches[0]!;
  const { endedAt, effectiveAt, value, provenance } = record;
  if (
    source?.source !== 'health_observation' ||
    source.recordId !== record.id ||
    source.contextRole ||
    source.supportingRecordFor?.length ||
    record.observationKind !== 'measurement' ||
    provenance.origin !== 'imported' ||
    provenance.source?.system !== 'healthkit' ||
    !provenance.source.sourceIdentifier ||
    value.kind !== 'quantity' ||
    value.unit !== 'count' ||
    !Number.isSafeInteger(value.amount) ||
    value.amount <= 0 ||
    !endedAt ||
    source.occurrence.startInclusive !== effectiveAt ||
    source.occurrence.endExclusive !== endedAt ||
    compareTimestamps(effectiveAt, calendar.interval.fromInclusive) < 0 ||
    compareTimestamps(effectiveAt, endedAt) >= 0 ||
    compareTimestamps(endedAt, calendar.effectiveCutoff) > 0 ||
    compareTimestamps(endedAt, calendar.interval.toExclusive) >= 0 ||
    compareTimestamps(record.ingestedAt, calendar.generationCutoff) > 0
  )
    return;
  // Minute-aligned endpoints avoid truncating fractional seconds or rounding
  // a short packet into a claim. Compute elapsed time from absolute instants.
  const wholeMinute =
    /T[0-9]{2}:[0-9]{2}:00(?:\.0+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/;
  if (!wholeMinute.test(effectiveAt) || !wholeMinute.test(endedAt)) return;
  const start = new Date(effectiveAt);
  const end = new Date(endedAt);
  const minutes = (end.getTime() - start.getTime()) / 60_000;
  if (
    !Number.isSafeInteger(minutes) ||
    minutes < 1 ||
    !matchingEndpointOffsets(start, end, calendar.identity.timeZone)
  )
    return;
  return {
    text: t('dailyReport.analysis.measuredStepInterval', {
      minutes,
      count: value.amount.toLocaleString('ko-KR'),
    }),
    sourceReferences: [{ source: source.source, recordId: source.recordId }],
  };
}
