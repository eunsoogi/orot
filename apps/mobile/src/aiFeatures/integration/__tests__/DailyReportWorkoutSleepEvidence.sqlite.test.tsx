import { render, screen } from '@testing-library/react-native';
import { DailyReportOutputSchema, HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import type { createDailyReportFeature } from '../dailyReportFeature';
import { dailyReportEmptyActivity } from '../dailyReportEmptyActivity';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';

function renderSavedReport(
  saved: Parameters<typeof DailyReportSavedSection>[0]['saved'],
  lookup: ReturnType<typeof createDailyReportStorage>['lookup'],
) {
  return render(
    <DailyReportSavedSection
      saved={saved}
      feature={{ lookup } as ReturnType<typeof createDailyReportFeature>}
      onChat={jest.fn()}
      onStale={jest.fn()}
    />,
  );
}

test.each(['no-sleep-record', 'in-bed-only', 'asleep'] as const)(
  'one successfully checked empty workout window is independent of sleep evidence (%s)',
  async sleep => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-report-activity-'));
    const path = join(directory, 'records.sqlite');
    const native = calendarFixture();
    native.revoke();
    let connection = openSqliteTestDatabase(path);
    try {
      const { database } = connection;
      await runMigrations(database);
      const records = createRecordRepository(database);
      // Keep one unrelated observation so a checked-empty sleep window can still produce a report.
      await records.put('health_observation', calendarTestObservation);
      if (sleep !== 'no-sleep-record')
        await records.put(
          'health_observation',
          HealthObservationSchema.parse({
            ...calendarTestObservation,
            id: 'synthetic-sleep-interval',
            concept: 'sleep',
            observationKind: 'other',
            effectiveAt: '2035-01-01T02:00:00Z',
            endedAt: '2035-01-01T05:00:00Z',
            recordedAt: '2035-01-01T05:00:00Z',
            ingestedAt: '2035-01-01T05:00:00Z',
            value: {
              kind: 'text',
              text: sleep === 'asleep' ? 'asleepCore' : 'inBed',
            },
          }),
        );

      const { run } = calendarReportService(database, native);
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw new Error(JSON.stringify(completed));

      connection.close();
      connection = openSqliteTestDatabase(path);
      const storage = createDailyReportStorage(
        connection.database,
        native.read,
      );
      const saved = await storage.lookup(completed.context.identity);
      if (saved.status !== 'saved') throw new Error(saved.status);
      expect(saved.runId).toBe('calendar-report');
      const validatedReport = DailyReportOutputSchema.parse(completed.report);
      expect(saved.report).toEqual(validatedReport);

      const recordedWorkoutZero = '기록된 운동: 0회';
      const noSleepRecord = '수면 기록이 없어요.';
      const noAsleep = '잠든 구간은 기록되지 않았어요.';
      const measured = '기록된 수면 시간은 3시간 0분';
      // Checked-empty markers have no citation, while an observed interval
      // preserves its source even when it cannot establish any time asleep.
      expect(dailyReportEmptyActivity(saved.report.coverage)).toEqual(
        sleep === 'no-sleep-record'
          ? [recordedWorkoutZero, noSleepRecord]
          : [recordedWorkoutZero],
      );
      const sleepClaims = saved.report.supportedContext.filter(
        claim =>
          claim.section === 'patterns' &&
          claim.sourceReferences.some(
            ref => ref.recordId === 'synthetic-sleep-interval',
          ),
      );
      if (sleep === 'no-sleep-record') {
        expect(sleepClaims).toEqual([]);
      } else {
        expect(sleepClaims).toEqual([
          expect.objectContaining({
            text: expect.stringContaining(
              sleep === 'asleep' ? measured : noAsleep,
            ),
            sourceReferences: [
              {
                source: 'health_observation',
                recordId: 'synthetic-sleep-interval',
              },
            ],
          }),
        ]);
      }

      const view = await renderSavedReport(saved, storage.lookup);
      try {
        expect(screen.getByText('저장된 버전 1')).toBeVisible();
        if (sleep === 'asleep')
          expect(screen.getByText(measured, { exact: false })).toBeVisible();
        else
          expect(
            screen.queryByText('기록된 수면 시간은', { exact: false }),
          ).toBeNull();
        expect(screen.queryByText('0시간 0분', { exact: false })).toBeNull();
      } finally {
        await view.unmount();
      }
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

// A real admitted workout must survive producer ranking, persistence and the card.
test.each(['mixed', 'heart-only', 'restricted-workout'] as const)(
  'keeps mixed focus grounded in the selected sources on reopen (%s)',
  async mode => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-report-mixed-'));
    const path = join(directory, 'records.sqlite');
    const native = calendarFixture();
    native.revoke();
    let connection = openSqliteTestDatabase(path);
    try {
      await runMigrations(connection.database);
      const records = createRecordRepository(connection.database);
      const source = { source: 'health_observation' as const };
      const sleep = HealthObservationSchema.parse({
        ...calendarTestObservation,
        id: 'observed-sleep',
        observationKind: 'other',
        concept: 'sleep',
        effectiveAt: '2035-01-01T02:00:00Z',
        endedAt: '2035-01-01T05:00:00Z',
        value: { kind: 'text', text: 'asleepCore' },
      });
      const workout = HealthObservationSchema.parse({
        ...calendarTestObservation,
        id: 'observed-workout',
        concept: 'workout_duration',
        effectiveAt: '2035-01-01T08:00:00Z',
        endedAt: '2035-01-01T08:30:00Z',
        value: { kind: 'quantity', amount: 30, unit: 'min' },
        workout: { activityType: 37, activityName: 'running' },
      });
      const mixed = mode !== 'heart-only';
      for (const item of mixed
        ? [calendarTestObservation, sleep, workout]
        : [calendarTestObservation])
        await records.put('health_observation', item);
      const request = calendarTestRequest();
      const { run } = calendarReportService(connection.database, native);
      const completed = await run(
        mode === 'restricted-workout'
          ? {
              ...request,
              scope: { sourceIds: [calendarTestObservation.id, sleep.id] },
            }
          : request,
      );
      if (completed.status !== 'completed') throw new Error(completed.status);
      connection.close();
      connection = openSqliteTestDatabase(path);
      const storage = createDailyReportStorage(
        connection.database,
        native.read,
      );
      const saved = await storage.lookup(completed.context.identity);
      if (saved.status !== 'saved') throw new Error(saved.status);
      const validatedReport = DailyReportOutputSchema.parse(completed.report);
      expect(saved.report).toEqual(validatedReport);
      const focus = saved.report.supportedContext.filter(claim => claim.focus);
      const pulseText = '기록된 심박수 측정값은 72 회/분이에요.';
      expect(focus[0]).toMatchObject({
        focus: 'takeaway',
        text: pulseText,
        sourceReferences: [{ ...source, recordId: calendarTestObservation.id }],
      });
      expect(focus.filter(claim => claim.focus === 'follow_up')).toEqual([]);
      const cited = focus.flatMap(claim => claim.sourceReferences);
      const ids = [calendarTestObservation.id];
      if (mixed) ids.push(sleep.id);
      if (mode === 'mixed') ids.push(workout.id);
      expect(new Set(cited.map(ref => ref.recordId))).toEqual(new Set(ids));
      expect(cited.every(ref => ref.source === source.source)).toBe(true);
      const workoutText = '기록된 운동: 1회';
      const workouts = saved.report.supportedContext.filter(
        claim => claim.text === workoutText,
      );
      expect(workouts).toEqual(
        mode === 'mixed'
          ? [
              {
                text: workoutText,
                section: 'patterns',
                focus: 'observation',
                sourceReferences: [{ ...source, recordId: workout.id }],
              },
            ]
          : [],
      );
      for (const report of [completed.report, saved.report]) {
        const displayed = { ...saved, report };
        const view = await renderSavedReport(displayed, storage.lookup);
        try {
          expect(screen.queryAllByText(pulseText)).toHaveLength(1);
          expect(screen.queryByText(/평소 기록과 비교하지 않아/)).toBeNull();
          expect(screen.queryAllByText(workoutText)).toHaveLength(
            mode === 'mixed' ? 1 : 0,
          );
        } finally {
          await view.unmount();
        }
      }
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
