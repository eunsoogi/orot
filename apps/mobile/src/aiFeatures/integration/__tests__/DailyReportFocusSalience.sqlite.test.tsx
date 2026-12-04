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

import {
  intervalPulse,
  measurement,
  weightMeasurements,
} from '../testSupport/dailyReportSalienceFixtures';

const quiet = '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.';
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
      if (outsideHistory) {
        expect(focus).toHaveLength(2);
        expect(focus.find(item => item.focus === 'takeaway')?.text).toContain(
          '누락 또는 건너뜀',
        );
        expect(text).toContain('복용 여부가 확인되지 않은');
        expect(text).not.toMatch(
          /NHS SPS|중복 복용을 피하도록|복용·투여를 완료/,
        );
        expect(
          focus.find(item => item.focus === 'takeaway')?.sourceReferences,
        ).toEqual([
          { source: 'dose_event', recordId: 'missed-dose' },
          { source: 'dose_event', recordId: 'unconfirmed-dose' },
        ]);
        const change = focus.find(item => item.focus === 'change');
        expect(change?.sourceReferences).toEqual(
          expect.arrayContaining(
            weights.map(point => ({
              source: 'health_observation',
              recordId: point.id,
            })),
          ),
        );
        expect(text).toContain('과거 3일의 일별 중앙값 범위');
        expect(text).not.toContain('질병 진단 기준은 아니에요');
      } else {
        expect(focus).toHaveLength(todayWeight === undefined ? 1 : 2);
        expect(text).not.toContain(quiet);
        if (todayWeight === undefined) {
          expect(focus[0]?.sourceReferences).toEqual(
            (sparse ? ['pulse-a'] : ['pulse-a', 'pulse-b']).map(recordId => ({
              source: 'health_observation',
              recordId,
            })),
          );
          expect(focus[0]?.text).toBe(
            sparse
              ? '기록된 심박수 측정값은 101 회/분이에요.'
              : '심박수 기록은 101~102 회/분 범위였어요.',
          );
          expect(text).toMatch(/10[12]/);
        } else {
          expect(modelInput).toContain('61 kg');
          expect(modelInput).toContain('관측된 3일');
          expect(text).not.toContain(quiet);
          expect(text).toContain('61 kg');
          expect(text).toContain('함께 볼 기록');
          expect(text).toContain('같은 출처의 과거 관측 3일');
          expect(text).toContain('60~64 kg');
          expect(focus[0]?.sourceReferences).toEqual(
            expect.arrayContaining(
              weights.map(point => ({
                source: 'health_observation',
                recordId: point.id,
              })),
            ),
          );
          expect(
            reopened.report.supportedContext.some(
              item =>
                item.section === 'history' && item.text.includes('관측된 3일'),
            ),
          ).toBe(true);
        }
      }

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
