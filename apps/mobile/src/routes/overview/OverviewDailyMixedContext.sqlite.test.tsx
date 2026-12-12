import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const containing = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

test.each(['mixed', 'heart-only', 'restricted'] as const)(
  'the collapsed Daily report shows only its own admitted context (%s)',
  async mode => {
    const folder = mkdtempSync(join(tmpdir(), 'orot-daily-overview-context-'));
    const file = join(folder, 'daily.sqlite');
    let connection = openSqliteTestDatabase(file);
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const records = createRecordRepository(connection.database);
      const observation = calendarTestObservation;
      await records.put('health_observation', observation);
      const sleep = HealthObservationSchema.parse({
        ...observation,
        id: 'same-day-sleep',
        observationKind: 'other',
        concept: 'sleep',
        effectiveAt: '2035-01-01T02:00:00Z',
        endedAt: '2035-01-01T05:00:00Z',
        value: { kind: 'text', text: 'asleepCore' },
      });
      const workout = HealthObservationSchema.parse({
        ...observation,
        id: 'same-day-run',
        concept: 'workout_duration',
        effectiveAt: '2035-01-01T08:00:00Z',
        endedAt: '2035-01-01T08:30:00Z',
        value: { kind: 'quantity', amount: 30, unit: 'min' },
        workout: { activityType: 37, activityName: 'running' },
      });
      await records.put('health_observation', {
        ...workout,
        id: 'prior-day-run',
        effectiveAt: '2034-12-31T08:00:00Z',
        endedAt: '2034-12-31T08:30:00Z',
      });
      if (mode !== 'heart-only') {
        await records.put('health_observation', sleep);
        await records.put('health_observation', workout);
      }
      const request = calendarTestRequest();
      const { run } = calendarReportService(connection.database, native);
      const result = await run(
        mode === 'restricted'
          ? { ...request, scope: { sourceIds: [observation.id] } }
          : request,
      );
      if (result.status !== 'completed') throw new Error(result.status);
      connection.close();
      connection = openSqliteTestDatabase(file);
      const storage = createDailyReportStorage(
        connection.database,
        native.read,
      );
      const saved = await storage.lookup(result.context.identity);
      if (saved.status !== 'saved') throw new Error(saved.status);
      const lead = saved.report.supportedContext.find(
        item => item.focus === 'takeaway',
      );
      expect(lead?.text).toBeTruthy();
      expect(
        saved.report.supportedContext
          .filter(item => item.focus !== undefined)
          .flatMap(item => item.sourceReferences)
          .map(ref => ref.recordId),
      ).not.toContain('prior-day-run');
      const workoutText = '기록된 운동: 1회';
      const view = await render(
        <OverviewRetainedDailyWidget
          read={{ status: 'saved', value: saved }}
          busy={false}
          disabled={false}
          onCreate={jest.fn()}
          dailyReportSources={undefined}
          canAct={() => true}
          invalidate={jest.fn()}
        />,
      );
      try {
        const body = within(
          screen.getByTestId('overview-artifact-daily-report-body'),
        );
        expect(body.getByText(containing(lead!.text))).toBeVisible();
        expect(body.queryAllByText(containing(workoutText))).toHaveLength(
          mode === 'mixed' ? 1 : 0,
        );
        expect(body.queryByText(/기록된 운동: 0회/)).toBeNull();
        const sleepClaim = saved.report.supportedContext.find(
          item =>
            item.focus === 'observation' &&
            item.sourceReferences.some(ref => ref.recordId === sleep.id),
        );
        if (mode === 'mixed') {
          expect(sleepClaim).toBeDefined();
          expect(body.getByText(containing(sleepClaim!.text))).toBeVisible();
        } else expect(sleepClaim).toBeUndefined();
        await fireEvent.press(
          screen.getByTestId('overview-artifact-daily-report-details'),
        );
        const detail = within(
          await screen.findByTestId('overview-daily-report-detail'),
        );
        expect(detail.queryAllByText(workoutText)).toHaveLength(
          mode === 'mixed' ? 1 : 0,
        );
      } finally {
        await view.unmount();
      }
    } finally {
      connection.close();
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
