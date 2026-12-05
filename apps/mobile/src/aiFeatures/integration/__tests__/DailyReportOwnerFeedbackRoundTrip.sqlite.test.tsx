import { render, screen } from '@testing-library/react-native';
import {
  type Appointment,
  type DoseEvent,
  type HealthObservation,
  AppointmentSchema,
  DailyReportOutputSchema,
  DoseEventSchema,
  HealthObservationSchema,
} from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { conversationDailyReportText } from '../conversationDailyReportText';
import { dailyReportMainClaims } from '../dailyReportFocus';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { measurement } from '../testSupport/dailyReportSalienceFixtures';

// Synthetic, non-identifying reproduction of the December 5 owner feedback on
// the installed build: an in-range blood pressure, a heart rate range, a sleep
// duration, a completed dose and a scheduled visit.
const meta = (id: string, at: string) => ({
  id,
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
});
const pressure = [
  ['2035-01-01', 122, 78],
  ['2034-12-28', 118, 75],
  ['2034-12-29', 125, 80],
  ['2034-12-30', 120, 76],
  ['2034-12-31', 128, 82],
].flatMap(([date, systolic, diastolic], day) => [
  measurement(
    `sys-${day}`,
    `${date}T01:00:00Z`,
    'blood_pressure_systolic',
    systolic as number,
    'mmHg',
  ),
  measurement(
    `dia-${day}`,
    `${date}T01:00:00Z`,
    'blood_pressure_diastolic',
    diastolic as number,
    'mmHg',
  ),
]);
const owner = [
  ...pressure,
  measurement('hr-1', '2035-01-01T02:00:00Z', 'heart_rate', 64, 'count/min'),
  measurement('hr-2', '2035-01-01T05:00:00Z', 'heart_rate', 92, 'count/min'),
  HealthObservationSchema.parse({
    ...calendarTestObservation,
    ...meta('sleep', '2035-01-01T00:00:00Z'),
    provenance: calendarTestObservation.provenance,
    concept: 'sleep',
    observationKind: 'other',
    endedAt: '2035-01-01T04:12:00Z',
    value: { kind: 'text', text: 'asleepCore' },
  }),
  AppointmentSchema.parse({
    ...meta('visit', '2035-01-01T07:00:00Z'),
    status: 'scheduled',
  }),
];
const dose = (id: string, eventKind: 'taken' | 'missed') =>
  DoseEventSchema.parse({
    ...meta(id, '2035-01-01T06:00:00Z'),
    eventKind,
    medicationAssertionId: 'synthetic-rx',
  });
const days = {
  quiet: [...owner, dose('dose', 'taken')],
  missedDose: [...owner, dose('dose', 'missed')],
};

test.each(Object.keys(days) as (keyof typeof days)[])(
  'owner pattern leads with the judgement and ties actions to records (%s)',
  async day => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const repository = createRecordRepository(connection.database);
      for (const record of days[day] as readonly (
        Appointment | DoseEvent | HealthObservation
      )[])
        if ('eventKind' in record) await repository.put('dose_event', record);
        else if ('concept' in record)
          await repository.put('health_observation', record);
        else await repository.put('appointment', record);
      const { run } = calendarReportService(connection.database, native);
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw new Error(JSON.stringify(completed));
      const reopened = await createDailyReportStorage(
        connection.database,
        native.read,
      ).lookup(completed.context.identity);
      if (reopened.status !== 'saved') throw new Error(reopened.status);
      const generated = dailyReportMainClaims(
        DailyReportOutputSchema.parse(completed.report).supportedContext,
        true,
      );
      expect(
        dailyReportMainClaims(reopened.report.supportedContext, true),
      ).toEqual(generated);
      const texts = generated.map(item => item.text);
      const all = texts.join(' ');
      const ids = (focus: string) =>
        generated
          .filter(item => item.focus === focus)
          .map(item => item.sourceReferences.map(ref => ref.recordId));
      // In-range blood pressure is judged once in the lead, never restated.
      expect(
        generated
          .filter(item => item.focus === 'similar')
          .map(item => item.text),
      ).toEqual(
        day === 'quiet'
          ? []
          : [
              '혈압 기록은 최근 같은 출처의 관측 범위 안이라 평소 흐름과 비슷해 보여요.',
            ],
      );
      expect(all).not.toMatch(/122|78 mmHg|mmHg/);
      expect(all.match(/혈압/g)).toHaveLength(day === 'quiet' ? 2 : 1); // lead or brief line, plus the quiet day's action
      // No internal source wording; heart rate and sleep carry a meaning.
      expect(all).not.toMatch(/출처 1|UTC|보고서 구간/);
      expect(all).toContain('64~92 회/분 범위였어요. 쉬는 중인지');
      expect(all).toContain('4시간 12분이에요. 수면으로 기록된 구간만');
      // Actions: 1-3, tied to same-day records, no visit or dose boilerplate.
      const follow = ids('follow_up');
      expect(follow.length).toBeGreaterThanOrEqual(1);
      expect(follow.length).toBeLessThanOrEqual(3);
      const actions = texts.slice(-follow.length).join(' ');
      expect(actions).not.toMatch(/진료 일정|상담 시|처방/);
      expect(all).not.toMatch(/정상이에요|건강해요|용량을 늘|용량을 줄/);
      if (day === 'quiet') {
        expect(texts[0]).toMatch(
          /^확인한 기록에서 먼저 살펴볼 변화는 찾지 못했어요\. 오늘 혈압 기록은 .+ 심박수, 수면 기록은 평소와 비교하는 지표가 아니어서/,
        );
        expect(ids('takeaway')[0]).toEqual(
          expect.arrayContaining(['sys-0', 'dia-0', 'hr-1', 'hr-2', 'sleep']),
        );
        expect(follow).toEqual([
          ['hr-1', 'hr-2'],
          ['sleep'],
          expect.arrayContaining(['sys-0', 'dia-0']),
        ]);
        expect(texts.at(-1)).toContain('같은 기기로 혈압 측정을 기록');
        expect(actions).not.toContain('복약');
      } else {
        expect(texts[0]).toContain('누락 또는 건너뜀');
        expect(follow[0]).toContain('dose');
        expect(texts.at(-follow.length)).toContain('복용 여부를 기록');
      }
      const transcript = conversationDailyReportText(reopened);
      const positions = texts.map(text => transcript.indexOf(text));
      expect(positions.every(position => position >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      // Evidence on demand keeps one comparison per blood pressure value,
      // without a second bare reading of the same records.
      const detail = reopened.report.supportedContext
        .filter(item => !item.focus)
        .map(item => item.text);
      expect(detail.filter(text => text.includes('수축기 혈압'))).toHaveLength(
        1,
      );
      const view = await render(
        <DailyReportSavedSection
          saved={reopened}
          feature={{ lookup: jest.fn() } as never}
          onChat={jest.fn()}
          onStale={jest.fn()}
        />,
      );
      try {
        const shown = screen
          .getAllByText(/./)
          .map(node => [node.props.children].flat().join(''));
        const order = texts.map(text => shown.indexOf(text));
        expect(order.every(index => index >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
      } finally {
        await view.unmount();
      }
    } finally {
      connection.close();
    }
  },
);
