import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { conversationDailyReportText } from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';

test.each([false, true])(
  'fresh and reopened reports retain distinct findings (mixed=%s)',
  async mixed => {
    const connection = openSqliteTestDatabase(':memory:');
    const calendar = calendarFixture();
    calendar.revoke();
    try {
      await runMigrations(connection.database);
      const repository = createRecordRepository(connection.database);
      const measurements = mixed
        ? ([
            ['a-pulse', 'heart_rate', 70, 'count/min'],
            ['b-pulse', 'heart_rate', 71, 'bpm'],
            ['c-pulse', 'heart_rate', 1, 'Hz'],
            ['d-temperature', 'body_temperature', 36, 'C'],
            ['e-temperature', 'body_temperature', 37, 'C'],
          ] as const)
        : ([['quiet-pulse', 'heart_rate', 70, 'count/min']] as const);
      for (const [id, concept, amount, unit] of measurements)
        await repository.put('health_observation', {
          ...calendarTestObservation,
          id,
          concept,
          value: { kind: 'quantity', amount, unit },
        });
      if (mixed)
        await repository.put('symptom_entry', {
          id: 'symptom',
          effectiveAt: '2035-01-01T02:00:00Z',
          recordedAt: '2035-01-01T02:00:00Z',
          ingestedAt: '2035-01-01T02:00:00Z',
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          description: '합성 증상',
          status: 'active',
        });
      const { run, generate } = calendarReportService(
        connection.database,
        calendar,
      );
      const fresh = await run(calendarTestRequest());
      if (fresh.status !== 'completed') throw new Error(JSON.stringify(fresh));
      const reopened = await createDailyReportStorage(
        connection.database,
        calendar.read,
      ).lookup(fresh.context.identity);
      if (reopened.status !== 'saved')
        throw new Error(JSON.stringify(reopened));
      expect(reopened.report).toEqual(fresh.report);
      const reused = await run(calendarTestRequest());
      expect(reused.status).toBe('reused');
      if (reused.status !== 'reused') throw new Error(JSON.stringify(reused));
      expect(reused.report).toEqual(fresh.report);
      expect(generate).toHaveBeenCalledTimes(1);
      const focus = fresh.report.supportedContext.filter(item => item.focus);
      const text = conversationDailyReportText(reopened);
      if (mixed) {
        expect(text).not.toContain('눈여겨볼 변화나 예외는 찾지 못했어요');
        expect(
          focus.some(item =>
            item.sourceReferences.some(ref => ref.recordId === 'a-pulse'),
          ),
        ).toBe(true);
        expect(
          focus.some(item =>
            item.sourceReferences.some(ref => ref.recordId === 'd-temperature'),
          ),
        ).toBe(true);
        expect(
          focus.find(item => item.focus === 'follow_up')?.sourceReferences,
        ).toContainEqual({ source: 'symptom_entry', recordId: 'symptom' });
        expect(
          focus.filter(item => item.focus === 'change').length,
        ).toBeLessThanOrEqual(3);
      } else {
        expect(text).not.toContain('눈여겨볼 변화나 예외는 찾지 못했어요');
        expect(text).toMatch(/기록된 심박수 측정값은 70 회\/분이에요\./);
        // A lone reading without same-source history names the missing record
        // and a next-day step instead of presenting the value as the judgement.
        expect(focus.map(item => item.focus)).toEqual([
          'takeaway',
          'gap',
          'follow_up',
        ]);
        expect(focus[0]?.text).toContain('최근 심박수 기록이 부족해요');
        for (const item of focus)
          expect(item.sourceReferences).toEqual([
            { source: 'health_observation', recordId: 'quiet-pulse' },
          ]);
      }
    } finally {
      connection.close();
    }
  },
);
