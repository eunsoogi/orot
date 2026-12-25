import '../../../../test-support/mocks/memoryDatabase';
import { createRecordRepository } from '@orot/storage';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { t } from '../../../i18n';
import * as civilTime from '../../../i18n/civilTime';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import {
  coverageWindow,
  putCoverageRecords,
} from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { runDailySummary } from '../testSupport/dailySummaryRun';
import {
  expectAppWords,
  expectDoseCountWords,
} from '../testSupport/earlyMorningRecords';
import { visitQuestionRun } from '../testSupport/externalVisitRun';
import {
  askAboutHealth,
  healthQuestions,
} from '../testSupport/healthQuestionRun';
import {
  doseTimes,
  putMedicationRecords,
  putReportedDose,
  repeatedDoseTimes,
} from '../testSupport/medicationRecords';
import { reportRoutes } from '../testSupport/reportRoutes';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
  // Nine hours ahead of UTC, wherever this test runs.
  jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('Asia/Seoul');
});
afterEach(() => jest.restoreAllMocks());

const { first, last, scheduled, confirmed } = doseTimes;
const sizes = ['short', 'dense'] as const;
const kinds = Object.keys(healthQuestions) as (keyof typeof healthQuestions)[];
const cases = kinds.flatMap(kind => sizes.map(size => [kind, size] as const));

/** The material and the sentence that repeats it give the local moments. */
function expectLocalDoseTimes(text: string) {
  for (const time of [first, last, confirmed]) {
    expect(text).toContain(time.shown);
    expect(text).not.toContain(time.instant.slice(0, 16));
  }
}
/** The counts of the first medication have the names that the app shows. */
function expectNamedDoseCounts(sent: string) {
  const plain = sent.replaceAll('\\', '');
  expect(plain).toContain(`"${t('healthRecords.medicationStatus.taken')}":2`);
  expect(plain).toContain(`"${t('healthRecords.medicationStatus.skipped')}":1`);
  expectDoseCountWords(sent);
}
/** The state of a schedule is a code for the model. No person reads it. */
const expectNoScheduleCode = (shown: string) =>
  expect(shown).not.toMatch(/registered|not_available|scheduleStatus/u);

describe.each(cases)(
  '%s with medications and a %s record set',
  (kind, size) => {
    test.each(reportRoutes)(
      'shows the local dose times when %s repeats its material',
      route =>
        withMigratedDatabase(async ({ database }) => {
          const records = createRecordRepository(database);
          await putCoverageRecords(records, size);
          await putMedicationRecords(records);
          const { outcome, bodies } = await askAboutHealth(
            database,
            route,
            kind,
            coverageWindow(size),
            repeatedDoseTimes,
          );
          expect(outcome).toMatchObject({ status: 'answer' });
          const sent = bodies.at(-1)!;
          expectLocalDoseTimes(sent);
          expectNamedDoseCounts(sent);
          expect(sent).toContain('scheduleStatus');
          const { answer } = outcome as { answer: string };
          expectLocalDoseTimes(answer);
          expectAppWords(answer);
          expectNoScheduleCode(answer);
        }),
    );
  },
);

describe.each(sizes)('with medications and a %s record set', size => {
  const { fromInclusive, toExclusive, timeZone } = coverageWindow(size);

  test.each(reportRoutes)(
    'a visit question of %s shows the local dose times it repeats',
    async route => {
      const { bodies, saved } = await visitQuestionRun(route, {
        window: { fromInclusive, toExclusive, timeZone },
        topics: ['medications'],
        seed: async records => {
          await putCoverageRecords(records, size);
          await putMedicationRecords(records);
        },
        rationale: repeatedDoseTimes,
      });
      expectLocalDoseTimes(bodies.at(-1)!);
      expectNamedDoseCounts(bodies.at(-1)!);
      expectLocalDoseTimes(JSON.parse(saved).rationale);
    },
  );

  test.each(reportRoutes)(
    'a Daily Summary of %s gives and keeps the local dose time',
    async route => {
      let given = '';
      const { report, reopened } = await runDailySummary(route, {
        day: { localDate: '2026-12-23', timeZone, now: toExclusive },
        seed: async database => {
          const records = createRecordRepository(database);
          await putCoverageRecords(records, size);
          await putMedicationRecords(records);
          await putReportedDose(records);
        },
        value: facts => {
          given = facts.map(({ text }) => text).join('\n');
          const dose = facts.find(({ text }) => text.includes('7 mL'))!;
          return { indexes: [dose.index] };
        },
      });
      expect(given).toContain(last.shown);
      expect(given).toContain('7 mL');
      expectAppWords(given);
      const shown = report.observations.map(({ text }) => text).join('\n');
      expect(shown).toContain(last.shown);
      expectAppWords(shown);
      expectNoScheduleCode(shown);
      expect(reopened).toEqual(report);
    },
  );
});

test('the list of doses gives local times and keeps the recorded unit', () =>
  withMigratedDatabase(async ({ database }) => {
    await putMedicationRecords(createRecordRepository(database));
    const batch = await createHealthContextTool(
      createHealthContextReader(database),
      new LocalEvidenceReferenceRegistry(),
      'rag',
      false,
      async () => coverageWindow('short'),
    ).search({
      input: {
        topics: ['medications'],
        detail: 'summary',
        window: {
          fromInclusive: coverageWindow('short').fromInclusive,
          toExclusive: coverageWindow('short').toExclusive,
          timeZone: 'Asia/Seoul',
          doseHistory: { page: 0, pageSize: 20 },
        },
      },
      operationRunId: 'synthetic-doses',
      operationKey: 'synthetic-doses',
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    if ('status' in batch) throw new Error('Expected the doses.');
    const text = batch.items.map(({ content }) => content).join('\n');
    for (const time of [first, last, scheduled])
      expect(text).toContain(time.shown);
    expect(text).toContain('"unit":"mL"');
    expectAppWords(text);
  }));
