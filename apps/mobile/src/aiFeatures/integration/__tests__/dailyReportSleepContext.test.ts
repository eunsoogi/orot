import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReportSleepContext } from '../dailyReportSleepContext';
import { expectRestoredDailyReportLead } from '../testSupport/expectRestoredDailyReportLead';
import { dailyReportMainClaims } from '../dailyReportFocus';
import { t } from '../../../i18n';

function window(
  date = '2035-01-01',
  zone = 'UTC',
  at = '2035-01-01T12:00:00Z',
) {
  const result = createDailyReportCalendarWindow({
    localDate: date,
    timeZone: zone,
    requestedAt: at,
  });
  if (result.status !== 'ready') throw new Error('fixture');
  return result.context;
}
function sample(
  id: string,
  stage: string,
  start: string,
  end: string,
  source = 'watch',
) {
  return {
    kind: 'health_observation' as const,
    record: HealthObservationSchema.parse({
      id,
      effectiveAt: start,
      endedAt: end,
      recordedAt: end,
      ingestedAt: end,
      provenance: {
        origin: 'imported',
        sourceRecordIds: [],
        source: { system: 'healthkit', sourceIdentifier: source },
      },
      reviewState: { status: 'unreviewed' },
      observationKind: 'other',
      concept: 'sleep',
      value: { kind: 'text', text: stage },
    }),
  };
}
const sources = (values: ReturnType<typeof sample>[]) =>
  values.map(item => ({
    source: item.kind,
    recordId: item.record.id,
    revision: 'synthetic',
    occurrence: {
      startInclusive: item.record.effectiveAt,
      endExclusive: item.record.endedAt,
    },
    ingestedAt: item.record.ingestedAt,
  }));

test('overlapping stages merge within a source, never count in-bed time or sum devices', () => {
  const values = [
    sample('in-bed', 'inBed', '2034-12-31T22:00:00Z', '2035-01-01T08:00:00Z'),
    sample('core', '3', '2034-12-31T23:00:00Z', '2035-01-01T02:00:00Z'),
    sample(
      'deep',
      'asleepDeep',
      '2035-01-01T01:00:00Z',
      '2035-01-01T03:00:00Z',
    ),
    sample(
      'other',
      'asleepREM',
      '2035-01-01T00:00:00Z',
      '2035-01-01T03:00:00Z',
      'ring',
    ),
  ];
  const facts = dailyReportSleepContext(values, sources(values), window());
  expect(facts).toHaveLength(2);
  expect(
    facts.every(f => f.text.includes('기록된 수면 시간은 3시간 0분')),
  ).toBe(true);
  expect(facts[0]!.sourceReferences).toHaveLength(3);
  expect(facts[0]!.text).toContain('보고서 구간');
  expect(facts[0]!.text).not.toContain('판단할 수 없어요');
});

test('DST elapsed intervals are clipped by civil-day bounds and conflicting or unknown stages do not become zero sleep', () => {
  const values = [
    sample(
      'dst',
      'asleepCore',
      '2026-11-01T01:00:00-04:00',
      '2026-11-01T02:00:00-05:00',
    ),
  ];
  const calendar = window(
    '2026-11-01',
    'America/New_York',
    '2026-11-01T12:00:00-05:00',
  );
  expect(
    dailyReportSleepContext(values, sources(values), calendar)[0]!.text,
  ).toContain('기록된 수면 시간은 2시간 0분');
  values.push(
    sample(
      'awake',
      'awake',
      '2026-11-01T01:30:00-04:00',
      '2026-11-01T01:45:00-04:00',
    ),
  );
  expect(
    dailyReportSleepContext(values, sources(values), calendar)[0]!.text,
  ).toContain('확정하지 않았어요');
  const unknown = [
    sample('unknown', '8', '2035-01-01T00:00:00Z', '2035-01-01T01:00:00Z'),
  ];
  const text = dailyReportSleepContext(unknown, sources(unknown), window())[0]!
    .text;
  expect(text).toContain('잠든 구간은 기록되지 않았어요');
  expect(text).toContain('알 수 없는 단계');
  expect(text).not.toContain('0시간');
  expect(dailyReportSleepContext([], [], window())).toEqual([]);
});

test.each(['quiet', 'conflict'] as const)(
  'sleep remains cited through consent, save and restore: %s',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const repo = createRecordRepository(connection.database);
      const value = sample(
        'sleep',
        'asleepCore',
        '2034-12-31T23:00:00Z',
        '2035-01-01T03:00:00Z',
      );
      await repo.put('health_observation', value.record);
      if (mode === 'conflict')
        await repo.put(
          'health_observation',
          sample(
            'awake',
            'awake',
            '2035-01-01T01:00:00Z',
            '2035-01-01T02:00:00Z',
          ).record,
        );
      const { run, generate, consent } = calendarReportService(
        connection.database,
        native,
      );
      const result = await run(calendarTestRequest());
      if (result.status !== 'completed')
        throw new Error(JSON.stringify(result));
      const detail =
        mode === 'quiet' ? '기록된 수면 시간은 3시간 0분' : '확정하지 않았어요';
      const fact = result.report.supportedContext.find(c =>
        c.text.includes(detail),
      );
      expect(fact?.section).toBe('patterns');
      const references = fact!.sourceReferences.map(
        ({ source, recordId }) => `${source}:${recordId}`,
      );
      expect(references.sort()).toEqual(
        mode === 'conflict'
          ? ['health_observation:awake', 'health_observation:sleep']
          : ['health_observation:sleep'],
      );
      expect(generate.mock.calls[0]![0]).toEqual(
        consent.mock.calls[0]![0].payload,
      );
      expect(JSON.stringify(generate.mock.calls[0]![0])).toContain(detail);
      const storage = createDailyReportStorage(
        connection.database,
        native.read,
      );
      const restored = await storage.lookup(result.context.identity);
      if (restored.status !== 'saved') throw new Error(restored.status);
      const routine = t('dailyReport.analysis.routineTakeaway');
      expectRestoredDailyReportLead(result.report, restored, {
        lead: mode === 'quiet' ? routine : detail,
        absent: mode === 'quiet' ? detail : routine,
      });
      const reused = await run(calendarTestRequest());
      if (reused.status !== 'reused') throw new Error(reused.status);
      expect(reused.runId).toBe(restored.runId);
      expect(dailyReportMainClaims(reused.report.supportedContext)).toEqual(
        dailyReportMainClaims(restored.report.supportedContext),
      );
      expect(generate).toHaveBeenCalledTimes(1);
      await repo.delete('health_observation', 'sleep');
      expect((await storage.lookup(result.context.identity)).status).toBe(
        'deleted',
      );
    } finally {
      connection.close();
    }
  },
);

test('sub-minute and future intervals remain truthful and source summaries are explicitly bounded', () => {
  const short = [
    sample(
      'short',
      'asleepCore',
      '2035-01-01T01:00:00Z',
      '2035-01-01T01:00:30Z',
    ),
  ];
  expect(
    dailyReportSleepContext(short, sources(short), window())[0]!.text,
  ).toContain('1분 미만');
  const future = [
    sample(
      'future',
      'asleepCore',
      '2035-01-01T11:00:00Z',
      '2035-01-01T13:00:00Z',
    ),
  ];
  expect(
    dailyReportSleepContext(future, sources(future), window())[0]!.text,
  ).toContain('유효하지 않은 구간');
  const many = ['a', 'b', 'c', 'd'].map(id =>
    sample(
      id,
      'asleepCore',
      '2035-01-01T01:00:00Z',
      '2035-01-01T02:00:00Z',
      id,
    ),
  );
  const facts = dailyReportSleepContext(many, sources(many), window());
  expect(facts).toHaveLength(4);
  expect(facts[3]!.text).toContain('일부 출처만');
  expect(facts[3]!.sourceReferences).toHaveLength(4);
});
