import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  notifyLocalSourceDeleted,
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
  type RemovedRecord,
} from '../../storage/localDataClearEvents';
import { recordsObservationOwner } from '../recordsObservationChanges';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';
import { isUnrelatedRecordsWorkoutDeletion } from '../recordsWorkoutMonthScope';
import {
  bindFixtureRecordsRepository,
  commitFixtureRecordsWorkoutWake,
  commitRecordsSamples,
  deleteRecordsSamples,
  observation,
} from '../testSupport/recordsObservedCommitFixture';
import {
  availableWorkoutMonthChart,
  openWorkoutFilter,
} from '../testSupport/workoutMonthChartPanelFixture';

test('only the current workout owner can admit an in-window source mutation; native linked deletion is still authoritative', async () => {
  const lane = await setup();
  const rival = openSqliteTestDatabase(':memory:');
  await runMigrations(rival.database);
  const other = createRecordRepository(rival.database);
  bindRecordsObservationImportOwner(other, rival.database, () => true);
  await bindFixtureRecordsRepository(lane.repository);
  const query = lane.queryWorkoutPeriodHeartRate;
  query.mockImplementation(async request => resultFor(request));
  const view = await openWorkoutFilter();
  try {
    expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const outside = new Date(Date.now() - 45 * 86_400_000).toISOString();
    await act(() =>
      commitRecordsSamples(other, 'heartRate', [{ id: 'other-owner', at }]),
    );
    await act(() =>
      commitRecordsSamples(lane.repository, 'heartRate', [
        { id: 'outside', at: outside },
      ]),
    );
    await act(() =>
      commitRecordsSamples(lane.repository, 'restingHeartRate', [
        { id: 'unrelated-category', at },
      ]),
    );
    await act(() =>
      commitRecordsSamples(
        other,
        'heartRate',
        [],
        new Set(['unmirrored-other']),
      ),
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/120 BPM/)).toBeVisible();

    query.mockImplementationOnce(async request => ({
      ...resultFor(request),
      mean: 125,
    }));
    await act(() =>
      commitFixtureRecordsWorkoutWake(lane.repository, 'workouts'),
    );
    expect(await screen.findByLabelText(/125 BPM/)).toBeVisible();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0].workouts).toHaveLength(
      query.mock.calls[0]![0].workouts.length + 1,
    );

    await act(() => lane.transition('background'));
    expect(screen.getByLabelText(/125 BPM/)).toBeVisible();
    await act(() =>
      commitRecordsSamples(
        lane.repository,
        'heartRate',
        [],
        new Set(['unmirrored-native-only']),
      ),
    );
    expect(screen.queryByLabelText(/125 BPM/)).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    rival.close();
    await lane.close();
  }
});

test.each([
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
] as const)(
  'committed %s removal preserves the settled Workout plot without a native reread',
  async (feature, concept) => {
    const lane = await setup();
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const query = lane.queryWorkoutPeriodHeartRate;
    query.mockImplementationOnce(availableWorkoutMonthChart);

    let view: Awaited<ReturnType<typeof openWorkoutFilter>> | undefined;
    let nextRead: ReturnType<typeof lane.holdNativeQuery> | undefined;
    let stopDeletion: (() => void) | undefined;
    try {
      await bindFixtureRecordsRepository(lane.repository);
      view = await openWorkoutFilter();
      await fireEvent(
        screen.getByTestId('health-records-workout-month-heart-rate'),
        'layout',
        { nativeEvent: { layout: { width: 390 } } },
      );
      const oldReading = /^운동 심박수, .*120 BPM$/;
      const plot = 'health-records-workout-heart-rate-chart-plot';
      expect(await screen.findByLabelText(oldReading)).toBeVisible();
      expect(screen.getByTestId(plot)).toBeVisible();
      expect(query).toHaveBeenCalledTimes(1);

      const period = query.mock.calls[0]![0];
      const at = new Date(Date.parse(period.fromInclusive) + 60_000);
      expect(at.getTime()).toBeLessThan(Date.parse(period.toExclusive));
      const seed = {
        id: 'synthetic-derived-heart-removal',
        at: at.toISOString(),
        bpm: 94,
      };
      const row = observation(feature, seed);
      await act(() => commitRecordsSamples(lane.repository, feature, [seed]));
      expect(await lane.repository.get('health_observation', row.id)).toEqual(
        row,
      );
      expect(query).toHaveBeenCalledTimes(1);
      const owner = recordsObservationOwner(lane.repository);
      expect(owner?.current()).toBe(true);

      const published = jest.fn();
      stopDeletion = subscribeLocalSourceDeletion((origin, ids) => {
        if (!ids?.has(row.id)) return;
        const details = sourceDeletionDetailsInDispatch();
        const receipt = details?.healthKitRemovalOwner;
        published(
          origin,
          ids,
          details?.records?.get(row.id)?.concept,
          receipt?.database === owner?.database,
          receipt?.mayRefresh(),
        );
      }, 'healthkit');

      // Keep an accidental reread from restoring the plot before assertions.
      nextRead = lane.holdNativeQuery();
      await act(() => deleteRecordsSamples(lane.repository, feature, [seed]));
      expect(
        await lane.repository.get('health_observation', row.id),
      ).toBeNull();
      expect(published).toHaveBeenCalledTimes(1);
      expect(published).toHaveBeenCalledWith(
        'healthkit',
        new Set([row.id]),
        concept,
        true,
        true,
      );
      expect(recordsObservationOwner(lane.repository)).toBe(owner);
      expect(owner?.current()).toBe(true);
      expect({
        periodReads: query.mock.calls.length,
        plotPresent: screen.queryByTestId(plot) !== null,
        readingPresent: screen.queryByLabelText(oldReading) !== null,
      }).toEqual({ periodReads: 1, plotPresent: true, readingPresent: true });
      expect(screen.getByTestId(plot)).toBeVisible();
      expect(screen.getByLabelText(oldReading)).toBeVisible();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      expect(lane.querySamples).not.toHaveBeenCalled();
    } finally {
      stopDeletion?.();
      await view?.unmount();
      nextRead?.release(true);
      AppState.currentState = previousPhase;
      await lane.close();
    }
  },
);

test.each([
  'current proof',
  'absent receipt',
  'revoked proof',
  'local origin',
  'mixed general row',
  'general version',
  'unknown ID',
  'unknown shape',
] as const)('Workout requires sufficient derived-removal proof: %s', mode => {
  const derived = {
    kind: 'health_observation',
    concept: 'resting_heart_rate',
    observationKind: 'measurement',
    numeric: true,
  };
  const general = { ...derived, concept: 'heart_rate' };
  const records = new Map<string, RemovedRecord>([['derived', derived]]);
  if (mode === 'mixed general row') records.set('general', general);
  if (mode === 'general version')
    records.set('derived', { ...derived, later: [general], deleted: true });
  if (mode === 'unknown shape')
    records.set('derived', { ...derived, numeric: undefined });
  const ids = new Set(records.keys());
  if (mode === 'unknown ID') ids.add('missing');

  const mayRefresh = jest.fn(() => mode !== 'revoked proof');
  const scoped = jest.fn();
  const stop = subscribeLocalSourceDeletion((origin, removed) => {
    scoped(isUnrelatedRecordsWorkoutDeletion(removed, origin));
  });
  try {
    notifyLocalSourceDeleted(
      mode === 'local origin' ? 'local' : 'healthkit',
      ids,
      {
        records,
        ...(mode !== 'absent receipt' && {
          healthKitRemovalOwner: { database: {}, mayRefresh },
        }),
      },
    );
    expect(scoped.mock.calls).toEqual([[mode === 'current proof']]);
    expect(mayRefresh).toHaveBeenCalledTimes(
      mode === 'current proof' || mode === 'revoked proof' ? 1 : 0,
    );
  } finally {
    stop();
  }
});
