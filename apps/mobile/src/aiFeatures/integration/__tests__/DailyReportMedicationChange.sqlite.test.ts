import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyReportPresentation } from '../conversationDailyReportText';
import {
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';
import { createRecordRepository, runMigrations } from '@orot/storage';
import type { DoseEvent } from '@orot/domain';
import { importedDoseEvent } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReportBehaviorInsights } from '../dailyReportBehaviorInsights';
import { dailyReportAnalysis } from '../dailyReportAnalysis';
import { dailyReportMainClaims } from '../dailyReportFocus';

const currentAt = '2035-01-01T06:00:00Z';
const priorAt = '2034-12-31T06:00:00Z';
type Observed = Extract<DoseEvent, { eventKind: 'observed' }>;
const observation = (
  id: string,
  at: string,
  status: Observed['observationStatus'],
  change: Partial<Observed> = {},
): Observed => {
  const fixture = importedDoseEvent(id, at, status);
  return {
    ...fixture,
    ingestedAt: at,
    provenance: {
      ...fixture.provenance,
      source: { system: 'healthkit', sourceIdentifier: 'synthetic-source' },
    },
    ...change,
  };
};
const taken = observation('taken-current', currentAt, 'taken');
const skipped = observation('skipped-prior', priorAt, 'skipped');

test.each([
  ['same medication status contrast', [taken, skipped], true],
  ['routine completion alone', [taken], false],
  [
    'different medication',
    [taken, { ...skipped, medicationDefinitionId: 'foreign' }],
    false,
  ],
  [
    'old device changed',
    [
      taken,
      {
        ...skipped,
        provenance: {
          ...skipped.provenance,
          source: { system: 'healthkit', sourceIdentifier: 'other-device' },
        },
      },
    ],
    false,
  ],
  [
    'later snooze',
    [
      taken,
      skipped,
      observation('snoozed-later', '2034-12-31T09:00:00Z', 'snoozed'),
    ],
    false,
  ],
  [
    'ambiguous latest prior',
    [taken, skipped, observation('same-time', priorAt, 'taken')],
    false,
  ],
  [
    'ingested after cutoff',
    [taken, { ...skipped, ingestedAt: '2035-01-01T20:00:00Z' }],
    false,
  ],
  [
    'as-needed event',
    [{ ...taken, scheduleType: 'as_needed' }, skipped],
    false,
  ],
] as const)(
  'uses only comparable observed medication statuses: %s',
  async (_, events, expected) => {
    const fixture = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(fixture.database);
      const repository = createRecordRepository(fixture.database);
      await repository.transaction(async writer => {
        for (const value of events) await writer.put('dose_event', value);
      });
      const window = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00Z',
      });
      if (window.status !== 'ready')
        throw new Error('Invalid synthetic calendar.');
      const { values, behaviorValues, sourceSnapshot } =
        await readDailyReportSnapshot(fixture.database, window.context, {});
      const history = dailyReportBehaviorInsights(
        values,
        behaviorValues ?? [],
        sourceSnapshot.records,
        'UTC',
      );
      const focused = dailyReportMainClaims(
        dailyReportAnalysis(
          values,
          sourceSnapshot.records.slice(0, values.length),
          [],
          history,
          [],
        ),
        true,
      );
      const matches = focused.filter(claim =>
        claim.text.includes('같은 약의 이전 복약 기록에는'),
      );
      expect(matches).toEqual(
        expected
          ? [
              {
                text: '같은 약의 이전 복약 기록에는 건너뜀, 오늘 기록에는 복용 완료가 표시됐어요.',
                focus: 'takeaway',
                sourceReferences: [
                  { source: 'dose_event', recordId: 'skipped-prior' },
                  { source: 'dose_event', recordId: 'taken-current' },
                ],
              },
            ]
          : [],
      );
      if (expected) {
        expect(history[0]?.modelText).not.toContain(
          '같은 약의 이전 복약 기록에는',
        );
        expect(behaviorValues?.map(value => value.record.id)).toEqual([
          'skipped-prior',
        ]);
      }
    } finally {
      fixture.close();
    }
  },
);

test('one saved report reopens with both separate claims and their original sources', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(fixture.database);
    const repository = createRecordRepository(fixture.database);
    await repository.put('dose_event', taken);
    await repository.put('dose_event', skipped);
    await repository.put('health_observation', reportObservation);
    const effectiveAt = '2035-01-01T03:00:00Z';
    const endedAt = '2035-01-01T04:00:00Z';
    await repository.put('health_observation', {
      ...reportObservation,
      id: 'step-packet',
      effectiveAt,
      endedAt,
      recordedAt: effectiveAt,
      ingestedAt: endedAt,
      concept: 'step_count',
      provenance: {
        origin: 'imported',
        sourceRecordIds: ['step-packet'],
        source: { system: 'healthkit', sourceIdentifier: 'synthetic-watch' },
      },
      value: { kind: 'quantity', unit: 'count', amount: 1240 },
    });
    const model = reportProvider();
    const generate = jest.spyOn(model, 'generate');
    const generated = await reportService(
      fixture.database,
      model,
    )(reportRequest());
    if (generated.status !== 'completed')
      throw new Error('Report did not save.');
    const reopened = await createDailyReportStorage(fixture.database).lookup(
      generated.context.identity,
    );
    if (reopened.status !== 'saved') throw new Error('Report did not reopen.');
    expect(reopened.runId).toBe(generated.runId);
    expect(reopened.report).toEqual(generated.report);
    expect(generate).toHaveBeenCalledTimes(1);
    const citations: string[][] = [];
    const report = dailyReportPresentation(reopened, references =>
      citations.push(references.map(reference => reference.recordId)),
    );
    expect(report.sections[0]?.content).toContain(
      '같은 약의 이전 복약 기록에는 건너뜀',
    );
    expect(citations[0]).toEqual(['skipped-prior', 'taken-current']);
    const interval = report.sections.findIndex(section =>
      section.content.includes(
        '이 측정 구간(60분)에 1,240걸음이 기록됐어요. 하루 합계는 아니에요.',
      ),
    );
    expect(interval).toBeGreaterThan(0);
    // The grouped other-observations section also contains the measured pulse.
    expect(citations[interval]).toEqual(
      expect.arrayContaining(['step-packet', reportObservation.id]),
    );
  } finally {
    fixture.close();
  }
});
