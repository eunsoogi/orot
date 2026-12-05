import { render, screen } from '@testing-library/react-native';
import {
  type DoseEvent,
  type HealthObservation,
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
import {
  measurement,
  weightMeasurements,
} from '../testSupport/dailyReportSalienceFixtures';

const pulse = (id: string, at: string, amount: number) =>
  measurement(id, at, 'heart_rate', amount, 'count/min');
const sleep = HealthObservationSchema.parse({
  ...calendarTestObservation,
  id: 'sleep-interval',
  concept: 'sleep',
  observationKind: 'other',
  effectiveAt: '2035-01-01T00:00:00Z',
  endedAt: '2035-01-01T04:12:00Z',
  recordedAt: '2035-01-01T04:12:00Z',
  ingestedAt: '2035-01-01T04:12:00Z',
  value: { kind: 'text', text: 'asleepCore' },
});
const dose = (id: string, observationStatus: 'skipped' | 'not_logged') =>
  DoseEventSchema.parse({
    id,
    eventKind: 'observed',
    medicationDefinitionId: 'test-medication',
    observationStatus,
    effectiveAt: '2035-01-01T06:00:00Z',
    ingestedAt: '2035-01-01T06:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });

const days = {
  // Dose exception, a weight above its range, and a same-instant pulse conflict.
  mixed: [
    ...weightMeasurements(65),
    pulse('pulse-low', '2035-01-01T03:00:00Z', 100),
    pulse('pulse-high', '2035-01-01T03:00:00Z', 130),
    dose('missed-dose', 'skipped'),
    dose('unconfirmed-dose', 'not_logged'),
  ],
  // These point metrics are never compared, even with four prior same-source days.
  ...Object.fromEntries(
    (
      [
        ['heart_rate', 72, 'count/min'],
        ['body_temperature', 36.6, 'degC'],
        ['blood_glucose', 98, 'mg/dL'],
        ['oxygen_saturation', 97, '%'],
      ] as const
    ).map(([concept, amount, unit]) => [
      `uncompared:${concept}`,
      [
        '2035-01-01',
        '2034-12-28',
        '2034-12-29',
        '2034-12-30',
        '2034-12-31',
      ].map((date, index) =>
        measurement(
          `${concept}-${index}`,
          `${date}T03:00:00Z`,
          concept,
          amount,
          unit,
        ),
      ),
    ]),
  ),
  // Body mass is comparable, but no prior same-source days exist.
  comparableWithoutHistory: [
    measurement('weight-today', '2035-01-01T02:00:00Z', 'body_mass', 61, 'kg'),
  ],
  sleepOnly: [sleep],
};

test.each(Object.keys(days) as (keyof typeof days)[])(
  'generated and reopened Daily Summary agree on guidance (%s)',
  async day => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const repository = createRecordRepository(connection.database);
      for (const record of days[day] as readonly (
        DoseEvent | HealthObservation
      )[])
        if ('eventKind' in record) await repository.put('dose_event', record);
        else await repository.put('health_observation', record);
      const { run } = calendarReportService(connection.database, native);
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw new Error(JSON.stringify(completed));
      const reopened = await createDailyReportStorage(
        connection.database,
        native.read,
      ).lookup(completed.context.identity);
      if (reopened.status !== 'saved') throw new Error(reopened.status);
      // Saving normalizes claim text the same way for every reader.
      const generated = dailyReportMainClaims(
        DailyReportOutputSchema.parse(completed.report).supportedContext,
        true,
      );
      const restored = dailyReportMainClaims(
        reopened.report.supportedContext,
        true,
      );
      expect(restored).toEqual(generated);
      const texts = generated.map(item => item.text);
      const roles = generated.map(item => item.focus);
      const follow = generated.filter(item => item.focus === 'follow_up');
      expect(follow.length).toBeGreaterThanOrEqual(1);
      expect(follow.length).toBeLessThanOrEqual(3);
      const all = texts.join(' ');
      expect(all).not.toMatch(/정상이에요|건강해요|용량을 늘|용량을 줄/);
      if (day === 'mixed') {
        expect(roles.slice(0, 3)).toEqual(['takeaway', 'change', 'change']);
        expect(texts[0]).toContain('누락 또는 건너뜀');
        expect(texts[1]).toContain('체중 중앙값(65 kg)');
        expect(texts[2]).toContain('심박수');
      } else if (day.startsWith('uncompared:')) {
        expect(texts[0]).toContain('평소 기록과 비교하지 않아');
        expect(all).not.toContain('기록이 부족');
        expect(all).not.toMatch(/[a-z]+_[a-z]+/);
        expect(roles).toEqual(['takeaway', 'observation', 'follow_up']);
      } else if (day === 'comparableWithoutHistory') {
        expect(texts[0]).toContain('최근 체중 기록이 부족해요');
        expect(roles).toEqual(['takeaway', 'gap', 'follow_up']);
      } else {
        expect(roles).toEqual(['takeaway', 'observation', 'follow_up']);
        expect(texts[0]).toContain('평소와 비교할 수 있는 측정이 없어');
        expect(texts[1]).toContain('4시간 12분');
        expect(texts[2]).toContain('잠든 때부터 깬 때까지 빠진 구간이 없는지');
      }
      // The transcript and the saved card render the same primary order.
      const transcript = conversationDailyReportText(reopened);
      const positions = texts.map(text => transcript.indexOf(text));
      expect(positions.every(position => position >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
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
