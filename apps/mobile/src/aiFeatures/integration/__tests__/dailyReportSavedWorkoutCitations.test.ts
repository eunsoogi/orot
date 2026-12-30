import type { EvidenceReference } from '@orot/agent-runtime';
import { createDailyReportIdentity } from '@orot/domain';
import * as civilTime from '../../../i18n/civilTime';
import { dailyReportCitationPresentation } from '../dailyReportCitationPresentation';
import { sensorSummaryText } from '../dailyReportSensorFacts';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { summarizeProviderObservations } from '../providerObservationProjection';
import { workout, workoutLengths } from '../testSupport/timedRecords';

const identity = createDailyReportIdentity('2026-12-23', 'Asia/Seoul');
// The person travelled after the report was saved.
beforeEach(() =>
  jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('America/New_York'),
);
afterEach(() => jest.restoreAllMocks());

const rows = workoutLengths.map(({ minutes }, index) => ({
  kind: 'health_observation' as const,
  record: workout(
    `workout-${index}`,
    `2026-12-22T1${index + 5}:19:00.000Z`,
    minutes,
  ),
}));
const sources = rows.map(
  ({ record }) => ({ evidenceId: record.id }) as EvidenceReference,
);
const registry = {
  resolve: ({ evidenceId }: EvidenceReference) => ({
    locator: {
      kind: 'daily_report_source',
      source: 'health_observation',
      recordId: evidenceId,
    },
  }),
  readSource: async ({ evidenceId }: EvidenceReference) => ({
    status: 'available',
    document: {
      sourceKind: 'personal_record',
      records: rows.filter(({ record }) => record.id === evidenceId),
    },
  }),
} as unknown as LocalEvidenceReferenceRegistry;

const presented = (text: string, members: readonly number[]) =>
  dailyReportCitationPresentation(
    {
      identity,
      observations: [
        {
          text,
          sourceReferences: members.map(index => ({
            source: 'health_observation',
            recordId: rows[index]!.record.id,
          })),
        },
      ],
      supportedContext: [],
    },
    sources,
    registry,
    new AbortController().signal,
  );

const [summary] = summarizeProviderObservations(rows);
// The exact words of earlier app versions. They stay in saved reports.
const earlier =
  'workout_duration: 조회한 기록 4개 2026-12-22T15:19:00.000Z ~ 2026-12-22T18:19:00.000Z 최솟값 21, 최댓값 120.75, 평균 70.625 min';
const current =
  '기록된 운동 시간: 조회한 기록 4개 2026년 12월 23일 00:19 ~ 2026년 12월 23일 03:19 최솟값 21분, 최댓값 2시간 1분, 평균 1시간 11분';

test('a report writes the workouts of a day in the words of the app', () =>
  expect(sensorSummaryText(summary!.content, identity.timeZone)).toBe(current));

test.each([
  ['an earlier version', earlier],
  ['this version', current],
])('the statistic that %s saved still opens its records', async (_, text) => {
  expect(await presented(text, [0, 1, 2, 3])).toMatchObject({
    statistics: [[0, 1, 2, 3]],
    directSources: [],
    otherSources: [],
  });
});

test.each(['95.25 min', '1시간 35분'])(
  'a saved sentence on one workout of %s still opens its record',
  async length =>
    expect(await presented(`기록된 운동 시간: ${length}`, [2])).toMatchObject({
      directSources: [2],
      otherSources: [0, 1, 3],
    }),
);
