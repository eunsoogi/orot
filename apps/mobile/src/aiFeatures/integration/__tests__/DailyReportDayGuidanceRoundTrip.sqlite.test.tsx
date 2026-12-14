import { render, screen } from '@testing-library/react-native';
import {
  type DoseEvent,
  type HealthObservation,
  DailyReportOutputSchema,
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
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { dailyReportGuidanceDays } from '../testSupport/dailyReportGuidanceDays';

const days = dailyReportGuidanceDays;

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
      if (day === 'mixed') expect(follow.length).toBeGreaterThanOrEqual(1);
      expect(follow.length).toBeLessThanOrEqual(3);
      const all = texts.join(' ');
      expect(all).not.toMatch(
        /측정 상황이 함께|실제보다 짧게|빠진 구간이 없는지|기록이 부족/,
      );
      expect(all).not.toMatch(/정상이에요|건강해요|용량을 늘|용량을 줄/);
      if (day === 'mixed') {
        expect(roles.slice(0, 3)).toEqual(['takeaway', 'change', 'change']);
        expect(texts[0]).toContain('누락 또는 건너뜀');
        expect(texts[1]).toContain('체중 중앙값(65 kg)');
        expect(texts[2]).toContain('심박수');
      } else if (day.startsWith('uncompared:')) {
        const today = days[day]?.[0];
        if (!today || !('value' in today) || today.value.kind !== 'quantity')
          throw new Error('Expected a synthetic point measurement');
        expect(texts[0]).toContain(String(today.value.amount));
        expect(generated[0]?.sourceReferences).toEqual([
          { source: 'health_observation', recordId: today.id },
        ]);
        expect(all).not.toMatch(/기록이 부족|평소 기록과 비교하지 않아/);
        expect(all).not.toMatch(/[a-z]+_[a-z]+/);
        expect(roles).toEqual(['takeaway']);
      } else if (day === 'comparableWithoutHistory') {
        expect(texts[0]).toContain('체중');
        expect(roles).toEqual(['takeaway']);
      } else {
        expect(roles).toEqual(['takeaway']);
        expect(texts[0]).toContain('기록된 수면 시간은 4시간 12분');
        expect(texts[0]).not.toContain('평소와 비교할 수 있는 측정이 없어');
        expect(generated[0]?.sourceReferences).toEqual([
          { source: 'health_observation', recordId: 'sleep-interval' },
        ]);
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
