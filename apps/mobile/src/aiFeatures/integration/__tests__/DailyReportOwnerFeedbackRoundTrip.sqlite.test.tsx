import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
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
import { createRecordRepository } from '@orot/storage';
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
  'owner pattern cites exact comparisons and keeps only meaningful actions (%s)',
  async day => {
    const native = calendarFixture();
    native.revoke();
    await withMigratedDatabase(async connection => {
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
      // Same-source comparisons carry the actual day medians, without
      // claiming medical normality or inventing a paired cuff result.
      expect(all).toContain('수축기 혈압 중앙값(122 mmHg)');
      expect(all).toContain('이완기 혈압 중앙값(78 mmHg)');
      expect(all).not.toMatch(/64~92 회\/분|출처 1|UTC|보고서 구간/);
      expect(all).toContain('4시간 12분이에요.');
      expect(ids('observation')).toEqual([['sleep']]);
      expect(all).not.toMatch(
        /진료 일정|비슷한 시간에 같은 기기로|정상이에요|건강해요|용량을 늘|용량을 줄/,
      );
      if (day === 'quiet') {
        expect(ids('takeaway')[0]).toEqual(
          expect.arrayContaining(['sys-0', 'dia-0']),
        );
        expect(ids('similar')).toEqual([]);
        expect(ids('follow_up')).toEqual([]);
      } else {
        expect(texts[0]).toContain('누락 또는 건너뜀');
        const siblings = ids('similar');
        expect(siblings).toHaveLength(2);
        expect(siblings.find(refs => refs.includes('sys-0'))).not.toContain(
          'dia-0',
        );
        expect(siblings.find(refs => refs.includes('dia-0'))).not.toContain(
          'sys-0',
        );
        expect(siblings.flat()).toEqual(
          expect.arrayContaining(['sys-0', 'dia-0']),
        );
        expect(ids('follow_up')).toEqual([expect.arrayContaining(['dose'])]);
        expect(texts.at(-1)).toContain('복용 여부를 기록');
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
    });
  },
);
