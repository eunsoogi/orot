import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { captureOverviewAppState } from '../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setup } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';
import {
  bindFixtureRecordsRepository,
  commitRecordsSamples,
  observation,
} from '../testSupport/recordsObservedCommitFixture';
import { openWorkoutFilter } from '../testSupport/workoutMonthChartPanelFixture';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
const seed = {
  id: 'cca1e5c4-ac12-4739-bac7-8a1a0aabaf71',
  at: new Date(Date.now() - 3_600_000).toISOString(),
  bpm: 87,
};
const cached = () => screen.findByLabelText(/120 BPM/);

test('a real mirrored deletion on a foreign database cannot trigger an otherwise unrelated active workout chart reread', async () => {
  const lane = await setup();
  const other = openSqliteTestDatabase(':memory:');
  await runMigrations(other.database);
  const repo = createRecordRepository(other.database);
  bindRecordsObservationImportOwner(repo, other.database, () => true);
  await bindFixtureRecordsRepository(lane.repository);
  const heart = observation('heartRate', seed);
  await repo.put('health_observation', heart);
  const view = await openWorkoutFilter();
  try {
    await cached();
    await act(() =>
      commitRecordsSamples(repo, 'heartRate', [], new Set([heart.id])),
    );
    expect(await repo.get('health_observation', heart.id)).toBeNull();
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
  } finally {
    await view.unmount();
    other.close();
    await lane.close();
  }
});

test.each([
  'current',
  'protection lost',
  'cleared',
  'replaced',
  'locked during reproof',
] as const)(
  'a background workout deletion drains exactly once on a true app return only for the %s owner',
  async scenario => {
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    const appState = captureOverviewAppState();
    const lane = await setup();
    await bindFixtureRecordsRepository(lane.repository);
    const heart = observation('heartRate', seed);
    await lane.repository.put('health_observation', heart);
    const view = await openWorkoutFilter();
    try {
      await cached();
      AppState.currentState = 'background';
      await act(() => lane.transition('background'));
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      await act(() =>
        commitRecordsSamples(
          lane.repository,
          'heartRate',
          [],
          new Set([heart.id]),
        ),
      );
      expect(
        await lane.repository.get('health_observation', heart.id),
      ).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
      if (scenario === 'protection lost') {
        await act(() => lane.revoke());
        await act(() => lane.restoreProtection());
      }
      if (scenario === 'cleared') await act(notifyLocalDataCleared);
      if (scenario === 'replaced') lane.replaceOwner();
      await act(() => lane.transition('active'));
      // The adapter's foreground event alone is not an RN scene transition.
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      const proof =
        scenario === 'locked during reproof'
          ? lane.holdFirstProtectionProbe()
          : undefined;
      await act(() => appState.move('active'));
      if (proof) {
        await proof.entered;
        await act(() => lane.revoke());
        await act(() => proof.release(true));
        await act(() => lane.restoreProtection());
      }
      if (scenario === 'current') {
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        await cached();
      }
      await act(() => appState.move('active'));
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        scenario === 'current' ? 2 : 1,
      );
    } finally {
      await view.unmount();
      await lane.close();
      appState.restore();
      AppState.currentState = oldPhase;
    }
  },
);

test.each(['durably current', 'selection retired', 'local clear'] as const)(
  'a settled native workout page authorizes a reread only for its %s owner',
  async durable => {
    const lane = await setup();
    await bindFixtureRecordsRepository(lane.repository);
    let operation = true;
    const transaction = lane.repository.transaction;
    const view = await openWorkoutFilter();
    try {
      await cached();
      jest
        .spyOn(lane.repository, 'transaction')
        .mockImplementation(async work => {
          const out = await transaction(work);
          operation = false;
          if (durable === 'local clear') notifyLocalDataCleared();
          return out;
        });
      await act(async () => {
        await syncCommonObservationChanges({
          feature: 'workouts',
          repository: lane.repository,
          healthKit: {
            querySampleChanges: async () => ({
              status: 'completed',
              availability: 'available',
              readAuthorization: 'notObservable',
              addedSamples: [
                healthKitSample('workouts', {
                  id: seed.id,
                  startDate: seed.at,
                  endDate: new Date(Date.parse(seed.at) + 60_000).toISOString(),
                  value: 1,
                }),
              ],
              deletedSampleIds: [],
              cursor: 'observed-cursor-next',
              hasMore: false,
            }),
          },
          permissionPreviouslyRequested: true,
          operationCurrent: () => operation,
          committedWorkoutOwnerCurrent: () => durable !== 'selection retired',
          now: () => new Date().toISOString(),
        });
      });
      expect(
        await lane.repository.get(
          'health_observation',
          observation('workouts', seed).id,
        ),
      ).not.toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        durable === 'durably current' ? 2 : 1,
      );
      if (durable === 'durably current')
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toHaveLength(3);
      if (durable === 'local clear')
        expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
    } finally {
      await view.unmount();
      await lane.close();
    }
  },
);
