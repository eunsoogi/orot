import { HealthObservationSchema } from '@orot/domain';
import {
  createDailyReportCalendarWindow,
  dailyReportSourceRecordIsAvailable,
} from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReportOccurrence } from '../../../healthEvidence/healthContext/dailyReportOccurrence';
import { dailyReportAnalysis } from '../dailyReportAnalysis';
import { dailyReportMainClaims } from '../dailyReportFocus';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';
import { dailyReportSensorFacts } from '../dailyReportSensorFacts';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

const record = (
  id: string,
  effectiveAt: string,
  endedAt: string,
  sourceIdentifier = 'synthetic-watch',
  ingestedAt = endedAt,
) => ({
  kind: 'health_observation' as const,
  record: HealthObservationSchema.parse({
    ...calendarTestObservation,
    id,
    concept: 'step_count',
    effectiveAt,
    endedAt,
    recordedAt: undefined,
    ingestedAt,
    provenance: {
      origin: 'imported',
      sourceRecordIds: [id],
      source: { system: 'healthkit', sourceIdentifier },
    },
    value: { kind: 'quantity', unit: 'count', amount: 1240 },
  }),
});

const localDate = '2026-11-01';
const at = (time: string) => `${localDate}T${time}Z`;
const ordinary = record('steps', at('03:00:00'), at('04:00:00'));
const seoulCrossDay = record(
  'cross-day',
  '2026-10-31T14:30:00Z',
  '2026-10-31T15:30:00Z',
);

test.each([
  ['single Seoul interval', 'Asia/Seoul', [ordinary], 60],
  [
    'single New York interval after fold',
    'America/New_York',
    [record('local', at('07:00:00'), at('08:00:00'))],
    60,
  ],
  [
    'New York repeated hour',
    'America/New_York',
    [record('fold', at('05:10:00'), at('06:20:00'))],
    undefined,
  ],
  [
    'within one minute',
    'Asia/Seoul',
    [record('short', at('03:00:10'), at('03:00:50'))],
    undefined,
  ],
  [
    'same-source duplicate interval',
    'Asia/Seoul',
    [ordinary, record('duplicate', at('03:00:00'), at('04:00:00'))],
    undefined,
  ],
  [
    'overlapping phone and watch',
    'Asia/Seoul',
    [
      ordinary,
      record('phone', at('03:10:00'), at('03:30:00'), 'synthetic-phone'),
    ],
    undefined,
  ],
  [
    'crosses cutoff',
    'Asia/Seoul',
    [record('after', at('08:00:00'), at('10:00:00'))],
    undefined,
  ],
  [
    'ingested after cutoff',
    'Asia/Seoul',
    [record('late', at('03:00:00'), at('04:00:00'), undefined, at('10:00:00'))],
    undefined,
  ],
  ['starting in previous civil day', 'Asia/Seoul', [seoulCrossDay], undefined],
  ['no step packet', 'Asia/Seoul', [], undefined],
] as const)(
  'only displays exact bounded step evidence: %s',
  (scenario, timeZone, steps, minutes) => {
    const window = createDailyReportCalendarWindow({
      localDate,
      timeZone,
      requestedAt: at('09:00:00'),
    });
    if (window.status !== 'ready') throw new Error('Invalid synthetic day.');
    const pulse = {
      kind: 'health_observation' as const,
      record: HealthObservationSchema.parse({
        ...calendarTestObservation,
        id: 'pulse',
        effectiveAt: at('04:30:00'),
        recordedAt: at('04:30:00'),
        ingestedAt: at('04:30:00'),
      }),
    };
    const admitted = [pulse, ...steps].flatMap(value => {
      const temporal = dailyReportOccurrence(
        value,
        value.record,
        window.context,
      );
      if (!temporal) return [];
      const source = {
        ...temporal,
        source: value.kind,
        recordId: value.record.id,
        ingestedAt: value.record.ingestedAt,
      };
      return dailyReportSourceRecordIsAvailable(source, window.context)
        ? [{ value, source: { ...source, revision: 'synthetic' } }]
        : [];
    });
    const values = admitted.map(item => item.value);
    const sources = admitted.map(item => item.source);
    if (
      scenario === 'New York repeated hour' ||
      scenario === 'within one minute' ||
      scenario === 'same-source duplicate interval' ||
      scenario === 'overlapping phone and watch'
    ) {
      expect(sources.map(source => source.recordId)).toEqual([
        'pulse',
        ...steps.map(step => step.record.id),
      ]);
    }
    const facts = dailyReportSensorFacts(
      values,
      sources,
      window.context.identity.timeZone,
    );
    const selected = parseReportModelResponse({ indexes: [0] }, facts.facts);
    if (!selected) throw new Error('Invalid synthetic model selection.');
    const claims = dailyReportMainClaims(
      dailyReportAnalysis(
        values,
        sources,
        selected.indexes.flatMap(index => facts.sourceIndexes[index] ?? []),
        [],
        [],
        [],
        [],
        window.context,
      ),
      true,
    );
    expect(claims[0]?.sourceReferences).toEqual([
      { source: 'health_observation', recordId: 'pulse' },
    ]);
    const stepClaims = claims.filter(claim =>
      claim.sourceReferences.some(reference => reference.recordId !== 'pulse'),
    );
    if (minutes === undefined) expect(stepClaims).toEqual([]);
    else {
      expect(stepClaims).toEqual([
        {
          focus: 'observation',
          text: `이 측정 구간(${minutes}분)에 1,240걸음이 기록됐어요. 하루 합계는 아니에요.`,
          sourceReferences: [
            { source: 'health_observation', recordId: steps[0]?.record.id },
          ],
        },
      ]);
    }
  },
);
