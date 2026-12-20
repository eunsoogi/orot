import { type DailyReportOutput, HealthObservationSchema } from '@orot/domain';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';
import { measurement } from '../testSupport/dailyReportSalienceFixtures';
import { reopenedDailySummary } from '../testSupport/dailyReportReopenedSummary';

const days = [
  '2035-01-01',
  '2034-12-28',
  '2034-12-29',
  '2034-12-30',
  '2034-12-31',
];
/** Today's reading first, then up to four prior same-source days. */
const pressure = (systolic: number[], diastolic: number[]) =>
  (
    [
      ['sys', 'blood_pressure_systolic', systolic],
      ['dia', 'blood_pressure_diastolic', diastolic],
    ] as const
  ).flatMap(([id, concept, amounts]) =>
    amounts.map((amount, day) =>
      measurement(
        `${id}-${day}`,
        `${days[day]}T01:00:00Z`,
        concept,
        amount,
        'mmHg',
      ),
    ),
  );
const usualSystolic = [122, 118, 125, 120, 128];
const usualDiastolic = [78, 75, 80, 76, 82];
const stage = (id: string, text: string, from: string, to: string) =>
  HealthObservationSchema.parse({
    ...calendarTestObservation,
    id,
    concept: 'sleep',
    observationKind: 'other',
    effectiveAt: `2035-01-01T${from}:00Z`,
    endedAt: `2035-01-01T${to}:00Z`,
    recordedAt: `2035-01-01T${to}:00Z`,
    ingestedAt: `2035-01-01T${to}:00Z`,
    value: { kind: 'text', text },
  });
type Claim = DailyReportOutput['supportedContext'][number];
const ids = (claim: { sourceReferences: { recordId: string }[] }) =>
  claim.sourceReferences.map(ref => ref.recordId);

const of = (claims: Claim[], focus: string) =>
  claims.filter(item => item.focus === focus);
// Generic "혈압" only names systolic and diastolic judged alike.
const noMergedPressure = (claims: Claim[]) =>
  expect(
    claims
      .map(item => item.text)
      .join(' ')
      .replace(/(수축기|이완기) 혈압/g, ''),
  ).not.toContain('혈압');

test('only systolic outside its range: a systolic signal, a diastolic similar line', async () => {
  const claims = await reopenedDailySummary(
    pressure([132, 118, 125, 120, 128], usualDiastolic),
  );
  const similar = of(claims, 'similar');
  expect(claims[0]?.text).toContain('수축기 혈압 중앙값(132 mmHg)');
  expect(ids(claims[0]!)).toContain('sys-0');
  expect(similar.map(item => item.text)).toEqual([
    expect.stringContaining('이완기 혈압 중앙값(78 mmHg)'),
  ]);
  expect(ids(similar[0]!)).not.toContain('sys-0');
  noMergedPressure(claims);
  const follow = of(claims, 'follow_up');
  expect(follow[0]?.text).toContain('수축기 혈압 측정을 한 번 더');
  expect(ids(follow[0]!)).toContain('sys-0');
  expect(follow).toHaveLength(1);
});

test('only diastolic outside its range: the diastolic record is the cited signal', async () => {
  const claims = await reopenedDailySummary(
    pressure(usualSystolic, [84, 75, 80, 76, 82]),
  );
  expect(claims[0]?.text).toContain('이완기 혈압 중앙값(84 mmHg)');
  expect(ids(claims[0]!)).toContain('dia-0');
  expect(ids(claims[0]!)).not.toContain('sys-0');
  expect(of(claims, 'similar').map(item => item.text)).toEqual([
    expect.stringContaining('수축기 혈압 중앙값(122 mmHg)'),
  ]);
  expect(ids(of(claims, 'similar')[0]!)).not.toContain('dia-0');
  noMergedPressure(claims);
});

test('systolic in range and diastolic without history are judged separately', async () => {
  const claims = await reopenedDailySummary(pressure(usualSystolic, [78, 75]));
  expect(claims[0]?.text).toContain('수축기 혈압 중앙값(122 mmHg)');
  expect(claims.map(item => item.text).join(' ')).not.toContain('기록이 부족');
  const observation = of(claims, 'observation')[0]!;
  expect(ids(observation)).toContain('dia-0');
  expect(ids(observation)).not.toContain('sys-0');
  noMergedPressure(claims);
  const follow = of(claims, 'follow_up');
  expect(follow).toEqual([]);
});

test('systolic and diastolic use one lead but keep independent measurements', async () => {
  const claims = await reopenedDailySummary(
    pressure(usualSystolic, usualDiastolic),
  );
  expect(claims[0]?.text).toContain('수축기 혈압 중앙값(122 mmHg)');
  expect(claims[0]?.text).toContain('이완기 혈압 중앙값(78 mmHg)');
  expect(ids(claims[0]!)).toEqual(expect.arrayContaining(['sys-0', 'dia-0']));
  expect(of(claims, 'similar')).toEqual([]);
  expect(of(claims, 'follow_up')).toEqual([]);
});

test('a sleep-overlap-only summary still offers a next-day check', async () => {
  const claims = await reopenedDailySummary([
    stage('asleep', 'asleepCore', '00:00', '04:00'),
    stage('awake', 'awake', '01:00', '02:00'),
  ]);
  expect(claims[0]?.text).toBe(
    '한 출처의 수면 기록에서 깨어 있음과 수면 구간이 겹쳐, 오늘 수면 시간은 확정하지 않았어요.',
  );
  expect(claims.map(item => item.text).join(' ')).not.toMatch(
    /출처 1|UTC|보고서 구간/,
  );
  const follow = claims.filter(item => item.focus === 'follow_up');
  expect(follow.length).toBeGreaterThanOrEqual(1);
  expect(follow.length).toBeLessThanOrEqual(3);
  expect(follow[0]?.text).toContain('같은 출처의 수면 기록');
  expect(follow[0]?.text).toContain('구간이 다시 겹치는지 확인');
  expect(ids(follow[0]!)).toEqual(expect.arrayContaining(['asleep', 'awake']));
});

test('a sleep-only day leads with its recorded intervals once', async () => {
  const claims = await reopenedDailySummary([
    stage('asleep', 'asleepCore', '00:00', '04:12'),
  ]);
  expect(claims.map(item => item.focus)).toEqual(['takeaway']);
  expect(claims[0]?.text).toContain('기록된 수면 시간은 4시간 12분');
  expect(claims[0]?.text).not.toMatch(
    /체중|혈압|평소와 비교할 수 있는 측정이 없어/,
  );
  expect(claims[0]?.sourceReferences).toEqual([
    { source: 'health_observation', recordId: 'asleep' },
  ]);
});

test.each([true, false])(
  'only overlapping rows in the same source use its reported device model (%s)',
  async sameSource => {
    const rows = [
      stage('asleep', 'asleepCore', '00:00', '04:00'),
      stage('awake', 'awake', '01:00', '02:00'),
    ].map((row, index) => ({
      ...row,
      provenance: {
        ...row.provenance,
        source: {
          system: 'healthkit',
          sourceIdentifier:
            sameSource || index === 0 ? 'synthetic-watch' : 'synthetic-other',
          device: { model: 'Synthetic Watch' },
        },
      },
    }));
    const claims = await reopenedDailySummary(rows);
    const output = claims.map(claim => claim.text).join(' ');
    expect(output).not.toContain('같은 기기');
    if (sameSource) {
      expect(claims[0]?.text).toContain(
        'Synthetic Watch 모델로 표시된 수면 기록',
      );
      expect(claims[0]?.sourceReferences.map(ref => ref.recordId)).toEqual(
        expect.arrayContaining(['asleep', 'awake']),
      );
    } else {
      expect(output).not.toContain('수면 구간이 겹쳐');
      expect(output).not.toContain('구간이 다시 겹치는지 확인');
    }
  },
);
