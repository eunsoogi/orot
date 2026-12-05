import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DoseEventSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { conversationDailyReportText } from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';

import { expectDailyReportDayGuidance } from '../testSupport/expectDailyReportDayGuidance';
import {
  intervalPulse,
  measurement,
  weightMeasurements,
} from '../testSupport/dailyReportSalienceFixtures';

const pulseEndpoints = /첫 기록은.+마지막 기록은/;

test.each([
  { todayWeight: undefined, outsideHistory: false, missed: false },
  {
    todayWeight: undefined,
    outsideHistory: false,
    missed: false,
    sparse: true,
  },
  { todayWeight: undefined, outsideHistory: false, missed: false, mixed: true },
  { todayWeight: 61, outsideHistory: false, missed: false },
  { todayWeight: 65, outsideHistory: true, missed: true },
])(
  'prioritizes supported changes across data types without promoting endpoints ($todayWeight / $missed / interval=$mixed)',
  async ({ todayWeight, outsideHistory, missed, sparse, mixed }) => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const repository = createRecordRepository(connection.database);
      const weights = weightMeasurements(todayWeight);
      for (const point of [
        measurement(
          'pulse-a',
          '2035-01-01T01:00:00Z',
          'heart_rate',
          101,
          'count/min',
        ),
        measurement(
          'pulse-b',
          '2035-01-01T05:00:00Z',
          'heart_rate',
          102,
          'count/min',
        ),
        ...(mixed ? [intervalPulse()] : []),
        ...weights,
      ]) {
        if (sparse && point.id === 'pulse-b') continue;
        await repository.put('health_observation', point);
      }
      if (missed) {
        for (const [id, observationStatus] of [
          ['missed-dose', 'skipped'],
          ['unconfirmed-dose', 'not_logged'],
          ['routine-dose', 'taken'],
        ] as const)
          await repository.put(
            'dose_event',
            DoseEventSchema.parse({
              id,
              eventKind: 'observed',
              medicationDefinitionId: 'test-medication',
              observationStatus,
              effectiveAt: '2035-01-01T06:00:00Z',
              ingestedAt: '2035-01-01T06:00:00Z',
              provenance: { origin: 'user_reported', sourceRecordIds: [] },
              reviewState: { status: 'unreviewed' },
            }),
          );
      }
      const { run, generate } = calendarReportService(
        connection.database,
        native,
      );
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw new Error(JSON.stringify(completed));
      const storage = createDailyReportStorage(
        connection.database,
        native.read,
      );
      const reopened = await storage.lookup(completed.context.identity);
      if (reopened.status !== 'saved')
        throw new Error('Synthetic report unavailable after reopen');
      expect(reopened.runId).toBe(completed.runId);
      expect(reopened.report).toEqual(completed.report);
      expect(generate).toHaveBeenCalledTimes(1);
      const modelInput = JSON.stringify(generate.mock.calls[0]?.[0]);
      expect(modelInput).toContain('heart_rate');
      expect(modelInput).toContain('count/min');
      if (todayWeight !== undefined) expect(modelInput).toContain('body_mass');
      if (missed) expect(modelInput).toContain('skipped');

      const focus = reopened.report.supportedContext.filter(item => item.focus);
      const text = conversationDailyReportText(reopened);
      expect(text).not.toMatch(pulseEndpoints);
      expect(text).not.toMatch(/· 시각:|· 출처:|빠진 기록|Synthetic wearable/);
      if (!sparse && !mixed)
        expect(reopened.report.supportedContext).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              section: 'patterns',
              text: expect.stringMatching(pulseEndpoints),
              sourceReferences: [
                { source: 'health_observation', recordId: 'pulse-a' },
                { source: 'health_observation', recordId: 'pulse-b' },
              ],
            }),
          ]),
        );
      expectDailyReportDayGuidance({
        focus,
        text,
        modelInput,
        weights,
        report: reopened.report,
        case: outsideHistory
          ? 'exception'
          : todayWeight !== undefined
            ? 'routine'
            : sparse
              ? 'sparse'
              : 'unjudged',
      });

      for (const saved of [
        { ...reopened, report: completed.report },
        reopened,
      ]) {
        const resolveSources = jest
          .fn()
          .mockResolvedValue({ status: 'current', sources: [] });
        const view = await render(
          <DailyReportSavedSection
            saved={saved}
            feature={{ lookup: storage.lookup } as never}
            resolveSources={resolveSources}
            onOpenSource={jest.fn()}
            onChat={jest.fn()}
            onStale={jest.fn()}
          />,
        );
        try {
          for (const item of focus)
            expect(screen.getByText(item.text)).toBeVisible();
          expect(
            screen.queryByText(/· 시각:|· 출처:|빠진 기록|Synthetic wearable/),
          ).toBeNull();
          expect(screen.queryByText(pulseEndpoints)).toBeNull();
          await act(async () =>
            fireEvent.press(screen.getByText('기록 출처 확인')),
          );
          await waitFor(() =>
            expect(resolveSources).toHaveBeenCalledWith(
              saved.context.identity,
              saved.runId,
              saved.revision,
              expect.anything(),
              'presentation',
            ),
          );
        } finally {
          await view.unmount();
        }
      }
    } finally {
      connection.close();
    }
  },
);
