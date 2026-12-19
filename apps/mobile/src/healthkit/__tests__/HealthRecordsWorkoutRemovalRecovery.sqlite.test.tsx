import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { captureOverviewAppState } from '../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { setup } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { commitObservedCommonPage } from '../commonObservations/commitObservedCommonPage';
import {
  bindFixtureRecordsRepository,
  commitRecordsSamples,
  deleteRecordsSamples,
  observation,
} from '../testSupport/recordsObservedCommitFixture';
import {
  availableWorkoutMonthChart,
  chart,
  openWorkoutFilter,
} from '../testSupport/workoutMonthChartPanelFixture';

const plot = 'health-records-workout-heart-rate-chart-plot';
const oldReading = /^운동 심박수, .*120 BPM$/;
const newReading = /^운동 심박수, .*131 BPM$/;
const unavailable = /운동과 연결된 심박수를 확인할 수 없어요/;

async function replacement(
  request: Parameters<typeof availableWorkoutMonthChart>[0],
) {
  const result = await availableWorkoutMonthChart(request);
  return {
    ...result,
    mean: 131,
    days: result.days.map(day => ({ ...day, mean: 131 })),
  };
}

test.each([
  'mirrored',
  'native-only',
  'native-only while active',
  'native phase still inactive',
  'database owner replaced',
  'import approval retired',
  'locked before resume',
  'import approval retired during read',
] as const)('committed workout removal reproof: %s', async mode => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup();
  const state = captureOverviewAppState();
  const move = (next: 'background' | 'active') => {
    lane.transition(next);
    state.move(next);
  };
  const phase = (next: 'background' | 'active') => act(() => move(next));

  let transactionCurrent = true;
  let approvalCurrent = true;
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const query = lane.queryWorkoutPeriodHeartRate;
  query.mockImplementationOnce(availableWorkoutMonthChart);
  query.mockImplementation(async request => {
    received.resolve();
    if (mode === 'import approval retired during read') await release.promise;
    return replacement(request);
  });

  await bindFixtureRecordsRepository(lane.repository);
  const seed = {
    id: 'synthetic-mirrored-heart',
    at: lane.first.effectiveAt,
    bpm: 152,
  };
  const row = observation('heartRate', seed);
  if (mode === 'mirrored')
    await commitRecordsSamples(lane.repository, 'heartRate', [seed]);
  expect(Boolean(await lane.repository.get('health_observation', row.id))).toBe(
    mode === 'mirrored',
  );

  const view = await openWorkoutFilter();
  try {
    await fireEvent(
      screen.getByTestId('health-records-workout-month-heart-rate'),
      'layout',
      { nativeEvent: { layout: { width: 390 } } },
    );
    expect(await screen.findByLabelText(oldReading)).toBeVisible();
    expect(screen.getByTestId(plot)).toBeVisible();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0].workouts).toHaveLength(2);

    await phase('background');
    expect(screen.getByLabelText(oldReading)).toBeVisible();
    expect(screen.getByTestId(plot)).toBeVisible();
    await phase('active');
    expect(query).toHaveBeenCalledTimes(1);

    if (mode === 'mirrored') {
      await phase('background');
      await act(() =>
        deleteRecordsSamples(lane.repository, 'heartRate', [seed]),
      );
    } else {
      const transact = lane.repository.transaction.bind(lane.repository);
      const handoff = jest
        .spyOn(lane.repository, 'transaction')
        .mockImplementationOnce(async operation => {
          const committed = await transact(operation);
          // A real transaction has settled, but its import event has not
          // published yet. A scene transition can retire the live sync here.
          expect(
            await lane.repository.getSyncCheckpoint(
              'records-fixture-heartRate',
            ),
          ).toMatchObject({ value: 'anchored-native-removal' });
          if (mode !== 'native-only while active') {
            move('background');
            transactionCurrent = false;
          }
          return committed;
        });
      try {
        await act(async () => {
          const result = await commitObservedCommonPage({
            repository: lane.repository,
            feature: 'heartRate',
            candidates: [],
            deletedIds: new Set(['synthetic-native-only']),
            cursorToCommit: 'anchored-native-removal',
            checkpointKey: 'records-fixture-heartRate',
            now: () => new Date().toISOString(),
            assertCurrent() {
              if (!transactionCurrent)
                throw new Error('Fixture writer retired.');
            },
            current: () => transactionCurrent,
            committedCurrent: () => approvalCurrent,
          });
          expect(result).toEqual({ upserted: 0, deleted: 0 });
        });
      } finally {
        handoff.mockRestore();
      }
    }
    expect(await lane.repository.get('health_observation', row.id)).toBeNull();
    expect(screen.queryByLabelText(oldReading)).toBeNull();

    if (mode !== 'native-only while active') {
      expect(screen.queryByTestId(plot)).toBeNull();
      expect(chart().getByText(unavailable)).toBeVisible();
      expect(query).toHaveBeenCalledTimes(1);
    }
    // Ordinary sync operation expiry isn't withdrawal of the committed
    // source approval. A separately retired approval must block resumption.
    transactionCurrent = false;
    if (mode === 'database owner replaced') lane.replaceOwner();
    if (mode === 'import approval retired') approvalCurrent = false;
    if (mode === 'locked before resume') await act(() => lane.revoke());

    if (mode === 'native phase still inactive') {
      await act(() => state.move('active'));
      expect(query).toHaveBeenCalledTimes(1);
      expect(chart().getByText(unavailable)).toBeVisible();
    }
    await phase('active');
    const denied =
      mode === 'database owner replaced' ||
      mode === 'import approval retired' ||
      mode === 'locked before resume';
    if (mode === 'locked before resume')
      await act(() => lane.restoreProtection());

    if (denied) {
      expect(screen.queryByTestId(plot)).toBeNull();
      expect(chart().getByText(unavailable)).toBeVisible();
    } else {
      await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
      expect(query.mock.calls[1]?.[0].workouts).toEqual(
        query.mock.calls[0]?.[0].workouts,
      );
      if (mode === 'import approval retired during read') {
        await received.promise;
        approvalCurrent = false;
        await act(() => release.resolve());
        await waitFor(() =>
          expect(chart().getByText(unavailable)).toBeVisible(),
        );
        expect(screen.queryByLabelText(newReading)).toBeNull();
        expect(screen.queryByTestId(plot)).toBeNull();
      } else {
        expect(await screen.findByLabelText(newReading)).toBeVisible();
        expect(screen.getByTestId(plot)).toBeVisible();
      }
    }
    await phase('active');
    expect(query).toHaveBeenCalledTimes(denied ? 1 : 2);
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    expect(lane.querySamples).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await view.unmount();
    state.restore();
    AppState.currentState = previousPhase;
    await lane.close();
  }
});
