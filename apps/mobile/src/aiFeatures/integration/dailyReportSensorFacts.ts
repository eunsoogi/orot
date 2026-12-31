import type { DailyReportSourceRecord } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { visibleValue } from './evidenceSourceValues';
import { dailyReportFacts } from './dailyReportFacts';
import { materialConceptWord } from './materialWords';
import {
  readableAmount,
  readableHealthMaterial,
  readableMinutes,
  readableMoment,
} from './readableHealthMaterial';
import {
  isBulkSensorObservation,
  summarizeProviderObservations,
  type ProviderObservationSummary,
} from './providerObservationProjection';

/** Times in a fact are in the zone of its report. The model text of a summary
 * is written from the summary again, so the summary travels with that zone. */
export type SensorFactSummary =
  | { sensorSummary: ProviderObservationSummary; timeZone: string }
  | { sensorSummary?: undefined };

type SensorReportFact = ReturnType<typeof dailyReportFacts>[number] &
  SensorFactSummary;

/** A model fact owns all of its local members. Indexes never double as raw-row indexes
 * after sensor aggregation; symptoms and medication facts retain their original text.
 * `timeZone` is the zone of the report. The device can be in another one, and the
 * saved words must stay the same to find their records again. */
export function dailyReportSensorFacts(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  timeZone: string,
) {
  const original = dailyReportFacts(values, sources, timeZone);
  const groups = summarizeProviderObservations(
    values.filter(isBulkSensorObservation),
  );
  const byId = new Map(
    values.flatMap((value, index) =>
      isBulkSensorObservation(value) ? [[value.record.id, index] as const] : [],
    ),
  );
  const groupsByFirst = new Map<number, (typeof groups)[number]>();
  const grouped = new Set<number>();
  for (const group of groups) {
    const indexes = group.memberIds.map(id => {
      const index = byId.get(id);
      if (index === undefined || !isBulkSensorObservation(values[index]!))
        throw new Error('Sensor summary has an unknown source.');
      grouped.add(index);
      return index;
    });
    if (!indexes.length) throw new Error('Sensor summary has no sources.');
    groupsByFirst.set(
      indexes.reduce((first, index) => Math.min(first, index)),
      group,
    );
  }
  const facts: SensorReportFact[] = [];
  const sourceIndexes: number[][] = [];
  for (const [index, fact] of original.entries()) {
    const group = groupsByFirst.get(index);
    if (group) {
      const indexes = group.memberIds.map(id => byId.get(id)!);
      facts.push({
        text: sensorSummaryText(group.content, timeZone),
        modelText: JSON.stringify(
          readableHealthMaterial({ ...group.content }, timeZone),
        ),
        sensorSummary: group.content,
        timeZone,
        sourceReferences: indexes.map(member => ({
          source: sources[member]!.source,
          recordId: sources[member]!.recordId,
        })),
      });
      sourceIndexes.push(indexes);
    } else if (!grouped.has(index)) {
      // No fallback may leak a sensor row when an aggregate cannot be produced.
      if (isBulkSensorObservation(values[index]!))
        throw new Error('Sensor source is missing its local summary.');
      facts.push(fact);
      sourceIndexes.push([index]);
    }
  }
  return { facts, sourceIndexes };
}

const display = (value: number) => Number(value.toFixed(4));

/** The words of one summary: its period, its statistics and its sleep. */
type SummaryWords = readonly [
  period: string,
  statistics: string | undefined,
  sleep: string | undefined,
];

function summaryText(
  summary: ProviderObservationSummary,
  label: string,
  [period, statistics, sleep]: SummaryWords,
) {
  return [
    `${label}: 조회한 기록 ${summary.sampleCount}개`,
    period,
    statistics,
    sleep,
    summary.limitations.includes('conflicting_values_at_same_instant')
      ? '같은 시각의 값이 서로 달라 어느 기록이 정확한지 확인이 필요해요.'
      : undefined,
  ]
    .filter(part => part !== undefined)
    .join(' ');
}

/** Local presentation describes a retrieved subset, never a clinical normal range.
 * Its times are in the zone of the report, wherever the device is. */
export function sensorSummaryText(
  summary: ProviderObservationSummary,
  timeZone: string,
): string {
  const { period, statistics, sleep, concept } = summary;
  const amount = (value: number) =>
    readableAmount(display(value), summary.unit ?? '', concept).trimEnd();
  return summaryText(summary, materialConceptWord(concept), [
    `${readableMoment(period.fromInclusive, timeZone)} ~ ${readableMoment(period.toInclusive, timeZone)}`,
    statistics &&
      `최솟값 ${amount(statistics.minimum)}, 최댓값 ${amount(statistics.maximum)}, 평균 ${amount(statistics.mean)}`,
    sleep &&
      `관측 수면 구간 합계 ${readableMinutes(sleep.asleepSeconds / 60)} (단계 중첩 ${readableMinutes(sleep.overlappingStageSeconds / 60)})`,
  ]);
}

/** Saved reports keep the text of an earlier app version. It is only compared
 * with a saved observation to find its records, and is never shown anew. */
export function earlierSensorSummaryText(summary: ProviderObservationSummary) {
  const { period, statistics, sleep, concept } = summary;
  const label = visibleValue(concept, 'concept') ?? concept;
  const unit = summary.unit === 'count/min' ? '회/분' : (summary.unit ?? '');
  return summaryText(summary, label, [
    `${period.fromInclusive} ~ ${period.toInclusive}`,
    statistics &&
      `최솟값 ${display(statistics.minimum)}, 최댓값 ${display(statistics.maximum)}, 평균 ${display(statistics.mean)} ${unit}`,
    sleep &&
      `관측 수면 구간 합계 ${sleep.asleepSeconds}초 (단계 중첩 ${sleep.overlappingStageSeconds}초)`,
  ]);
}
