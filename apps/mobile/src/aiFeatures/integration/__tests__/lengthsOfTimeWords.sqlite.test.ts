import '../../../../test-support/mocks/memoryDatabase';
import type { DailyReportSourceRecord } from '@orot/domain';
import { chunkStructuredRecord } from '@orot/rag';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { compactVisitEvidence } from '../../../agent/visitQuestions/compactVisitEvidenceProjection';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import * as civilTime from '../../../i18n/civilTime';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { dailyReportFacts } from '../dailyReportFacts';
import { dailyReportProviderFacts } from '../dailyReportProjection';
import { dailyReportSensorFacts } from '../dailyReportSensorFacts';
import { dailyReportSynthesis } from '../dailyReportSynthesis';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { healthContextValues } from '../healthContextEvidence';
import { readableMaterialText } from '../materialValues';
import {
  providerJsonContent,
  providerRecordFacts,
} from '../providerObservationEvidence';
import { runDailySummary } from '../testSupport/dailySummaryRun';
import { expectAppWords } from '../testSupport/earlyMorningRecords';
import { reportRoutes } from '../testSupport/reportRoutes';
import {
  timedRecords,
  timedWindow,
  workout,
  workoutLengths,
} from '../testSupport/timedRecords';

connectResponsesAccount();
beforeEach(() =>
  jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('Asia/Seoul'),
);
afterEach(() => jest.restoreAllMocks());

type Unit = 'min' | 's';
const entries = (unit: Unit, share?: number): LocalHealthEvidenceRecord[] =>
  timedRecords(unit, share).map(record => ({
    kind: 'health_observation',
    record,
  }));
const sourcesOf = (rows: readonly LocalHealthEvidenceRecord[]) =>
  rows.map(({ kind, record }) => ({
    source: kind,
    recordId: record.id,
    occurrence: { startInclusive: record.effectiveAt },
  })) as unknown as DailyReportSourceRecord[];

/** Periods: every detail and form, with a requested calculation. */
const periodMaterial = (unit: Unit, share = 1) =>
  withMigratedDatabase(async ({ database }) => {
    const records = createRecordRepository(database);
    for (const record of timedRecords(unit, share))
      await records.put('health_observation', record);
    const texts: string[] = [];
    for (const topic of ['activity', 'sleep'] as const) {
      const report = await createHealthContextReader(database)(timedWindow, [
        topic,
      ]);
      const [concept, stored] =
        topic === 'activity'
          ? (['workout_duration', unit] as const)
          : (['sleep_asleep', 'min'] as const);
      const numeric = {
        comparison: {
          before: { fromDate: '2026-12-10', toDateExclusive: '2026-12-14' },
          after: { fromDate: '2026-12-14', toDateExclusive: '2026-12-19' },
        },
        threshold: {
          concept,
          unit: stored,
          operator: 'gt',
          value: 30.5 * share * (stored === 's' ? 60 : 1),
        },
      } as const;
      const scope = { kind: 'health_context', topic, window: timedWindow };
      for (const detail of ['summary', 'weekly', 'daily'] as const)
        for (const compact of [false, true]) {
          const typed = healthContextValues(
            scope as Parameters<typeof healthContextValues>[0],
            report,
            detail,
            compact,
            numeric,
          );
          texts.push(readableMaterialText(typed));
          for (const outputOnly of [false, true])
            texts.push(
              compactVisitEvidence(
                [['e0', 'personal_record', null, 'unknown', typed]],
                outputOnly,
                () => true,
              ),
            );
        }
    }
    return texts;
  });

/** Evidence search: single records and the summary of one sensor. */
async function searchMaterial(unit: Unit, share?: number) {
  const rows = entries(unit, share);
  return [
    providerJsonContent(
      new LocalEvidenceReferenceRegistry(),
      providerRecordFacts(rows),
      'health_overview: ',
    ),
    ...rows.map(({ record }) =>
      readableMaterialText(
        chunkStructuredRecord('health_observation', record as never).text,
      ),
    ),
  ];
}

/** Daily Summary: what the model gets for a group and for one record. */
async function dailyMaterial(unit: Unit, share?: number) {
  const rows = entries(unit, share);
  const data = { findIdentifiers: async () => [] };
  const single = rows.slice(0, 1);
  const facts = [
    ...dailyReportSensorFacts(rows, sourcesOf(rows), timedWindow.timeZone)
      .facts,
    ...dailyReportSensorFacts(single, sourcesOf(single), timedWindow.timeZone)
      .facts,
  ];
  const { signal } = new AbortController();
  return (await dailyReportProviderFacts(data, rows, facts, signal)).map(
    ({ text }) => text,
  );
}

/** Every number of a JSON text that stands alone, without a word around it. */
const bareNumbers = (texts: readonly string[]) =>
  texts.map(text =>
    [...text.replace(/"(?:[^"\\]|\\.)*"/gu, '""').matchAll(/-?\d[\d.e+-]*/gu)]
      .map(([number]) => number)
      .sort(),
  );

// The three builders, whatever they name their fields. A count stays when all
// lengths change; a number that changes with them is a length without a unit.
describe.each([
  ['periods', periodMaterial],
  ['evidence search', searchMaterial],
  ['Daily Summary', dailyMaterial],
] as const)('the lengths of time in the material of %s', (_, material) => {
  test.each(['min', 's'] as const)(
    'never stand as a number alone when stored in %s',
    async unit => {
      const texts = await material(unit);
      const longer = await material(unit, 1.25);
      expect(texts.length).toBeGreaterThan(1);
      expect(longer).not.toEqual(texts);
      expect(bareNumbers(longer)).toEqual(bareNumbers(texts));
      texts.forEach(expectAppWords);
      const all = texts.join('\n');
      for (const { shown } of [workoutLengths[0], workoutLengths[3]])
        expect(all).toContain(`"${shown}"`);
    },
  );

  test('are the same for minutes and seconds', async () =>
    expect(await material('s')).toEqual(await material('min')));
});

const workouts = workoutLengths.map(({ minutes }, index) =>
  workout(`length-${index}`, `2026-12-22T1${index + 5}:19:00.000Z`, minutes),
);
const rows = workouts.map(record => ({
  kind: 'health_observation' as const,
  record,
}));

test('the sentence on one workout says its length, and other amounts keep their commas', () => {
  const steps = {
    ...workouts[0]!,
    id: 'steps',
    concept: 'step_count',
    value: { kind: 'quantity' as const, amount: 12345, unit: 'count' },
  };
  const values = [
    ...rows,
    { kind: 'health_observation' as const, record: steps },
  ];
  const texts = dailyReportFacts(
    values,
    sourcesOf(values),
    timedWindow.timeZone,
  ).map(({ text }) => text);
  workoutLengths.forEach(({ shown }, index) =>
    expect(texts[index]).toMatch(
      new RegExp(`^기록된 운동 시간: ${shown} 시각: `, 'u'),
    ),
  );
  expect(texts.at(-1)).toMatch(/: 12,345 걸음 시각: /u);
  texts.forEach(expectAppWords);
});

test('the app-written sentences on workouts name them in words', () => {
  const [claim] = dailyReportSynthesis(rows, sourcesOf(rows), [0]);
  expect(claim!.text).toContain('기록된 운동 시간');
  expectAppWords(claim!.text);
});

test.each(reportRoutes)(
  'a Daily Summary of %s shows and keeps the lengths of the workouts',
  async route => {
    let given = '';
    const { report, reopened } = await runDailySummary(route, {
      day: {
        localDate: '2026-12-23',
        timeZone: 'Asia/Seoul',
        now: timedWindow.toExclusive,
      },
      seed: async database => {
        const records = createRecordRepository(database);
        for (const record of workouts)
          await records.put('health_observation', record);
      },
      value: facts => {
        given = facts.map(({ text }) => text).join('\n');
        return { indexes: [0] };
      },
    });
    expect(given).toContain('"minimum":"21분","maximum":"2시간 1분"');
    const shown = [...report.observations, ...report.supportedContext]
      .map(({ text }) => text)
      .join('\n');
    expect(shown).toContain('기록된 운동 시간: 조회한 기록 4개');
    expect(shown).toContain('최솟값 21분, 최댓값 2시간 1분');
    for (const text of [given, shown]) {
      expectAppWords(text);
      expect(text).not.toMatch(/45\.5|95\.25|120\.75/u);
    }
    expect(reopened).toEqual(report);
  },
);
