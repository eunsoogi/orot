import { notifyOverviewHeartRateImportCommitted } from '../../healthkit/workoutImportEvents';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/overviewDatabase';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import OverviewRoute from '../OverviewRoute';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { heartRate } from './testSupport/overviewHeartPanelRetryFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

const retry = 'overview-metric-load-retry';

test.each([
  'recovered',
  'bounded',
  'locked',
  'cohort-changed',
  'cohort-retimed',
  'during-read',
  'bridge-rejection',
  'busy-twice',
] as const)(
  'native-first deadline permits only a protected scoped replacement: %s',
  async mode => {
    const lane = await setup();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    jest.useFakeTimers();
    const ordinary = jest.mocked(readIsolatedOverview).mockClear();
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({
        selection: ['heartRate'],
        chart: { metrics: { heartRate }, quantityTruncated: false },
      });
      return 'published';
    });
    const read = lane.queryWorkoutPeriodHeartRate;
    read.mockImplementationOnce(async q => ({ ...resultFor(q), mean: 121 }));
    if (mode === 'bridge-rejection')
      read.mockRejectedValueOnce(new Error('Synthetic transport error'));
    else
      read.mockResolvedValueOnce({
        status: 'unavailable',
        reason: mode === 'busy-twice' ? 'busy' : 'timeout',
      });
    if (mode === 'bounded' || mode === 'busy-twice')
      read.mockResolvedValueOnce({
        status: 'unavailable',
        reason: mode === 'busy-twice' ? 'busy' : 'timeout',
      });
    else
      read.mockImplementationOnce(async q => {
        if (mode === 'during-read')
          await lane.repository.put('health_observation', lane.second);
        return { ...resultFor(q), mean: 123 };
      });

    const view = await render(
      <OverviewRoute
        appointment={null}
        appointmentState="ready"
        onOpenSchedule={jest.fn()}
        onEditMetricSelection={jest.fn()}
      />,
    );
    const move = (phase: 'active' | 'background') =>
      act(async () => {
        app.move(phase);
        lane.transition(phase);
      });
    try {
      expect(await screen.findByText('121 BPM')).toBeVisible();
      await move('background');
      await move('active');
      expect(screen.getByText('121 BPM')).toBeVisible();
      expect(read).toHaveBeenCalledTimes(1);

      const began = Date.now();
      await act(async () => {
        await lane.repository.delete('health_observation', lane.second.id);
        notifyLocalSourceDeleted('local', new Set([lane.second.id]));
      });
      if (mode === 'bridge-rejection') {
        expect(
          await screen.findByText('운동 기록에 접근할 수 없어요.'),
        ).toBeVisible();
        expect(screen.getByText('70 BPM')).toBeVisible();
        expect(screen.queryByTestId(retry)).toBeNull();
        expect(read).toHaveBeenCalledTimes(2);
        return;
      }
      expect(await screen.findByTestId(retry)).toBeVisible();
      // Native settlement beats the outer JS timer. The timeout is not the
      // JS deadline and cannot keep the source-deleted workout on screen.
      expect(Date.now() - began).toBeLessThan(15_000);
      expect(read).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('121 BPM')).toBeNull();
      expect(screen.getByText('70 BPM')).toBeVisible();
      const ordinaryReads = ordinary.mock.calls.length;

      if (mode === 'locked') await act(async () => lane.revoke());
      if (mode === 'cohort-changed')
        await lane.repository.put('health_observation', lane.second);
      if (mode === 'cohort-retimed')
        // The same workout ID with an edited end time.
        await lane.repository.put('health_observation', {
          ...lane.first,
          endedAt: new Date(
            Date.parse(lane.first.endedAt!) + 1000,
          ).toISOString(),
        });
      await fireEvent.press(screen.getByTestId(retry));
      if (mode === 'recovered') {
        expect(await screen.findByText('123 BPM')).toBeVisible();
        expect(read).toHaveBeenCalledTimes(3);
      } else if (
        mode === 'bounded' ||
        mode === 'during-read' ||
        mode === 'busy-twice'
      ) {
        expect(
          await screen.findByText('운동 기록에 접근할 수 없어요.'),
        ).toBeVisible();
        expect(read).toHaveBeenCalledTimes(3);
        expect(screen.queryByTestId(retry)).toBeNull();
      } else {
        expect(screen.queryByText('123 BPM')).toBeNull();
        expect(read).toHaveBeenCalledTimes(2);
      }
      if (read.mock.calls.length === 3)
        expect(read.mock.calls[2]?.[0]).toMatchObject({
          fromInclusive: read.mock.calls[1]?.[0].fromInclusive,
          toExclusive: read.mock.calls[1]?.[0].toExclusive,
          workouts: read.mock.calls[1]?.[0].workouts,
        });
      expect(ordinary).toHaveBeenCalledTimes(ordinaryReads);
      expect(screen.getByText('70 BPM')).toBeVisible();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      jest.useRealTimers();
      app.restore();
      AppState.currentState = previous;
      await lane.close();
    }
  },
);

test('retains an admitted Overview chart when a same-owner quiet refresh is discarded during lock', async () => {
  const lane = await setup();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const quiet = deferred<'discarded'>();
  const begin = deferred<undefined>();
  let owner = true;
  const proof = Object.assign(async () => owner, { ownerCurrent: () => owner });
  const ordinary = jest.mocked(readIsolatedOverview).mockClear();
  ordinary
    .mockImplementationOnce(async (_date, _signal, publish) => {
      publish(
        {
          selection: ['heartRate'],
          chart: { metrics: { heartRate }, quantityTruncated: false },
        },
        proof,
      );
      return 'published';
    })
    .mockImplementationOnce(async () => {
      begin.resolve(undefined);
      return quiet.promise;
    });
  const native = lane.queryWorkoutPeriodHeartRate;
  native.mockImplementationOnce(async q => ({ ...resultFor(q), mean: 121 }));
  native.mockImplementationOnce(async () => new Promise(() => {}));
  const view = await render(
    <OverviewRoute
      appointment={null}
      appointmentState="ready"
      onOpenSchedule={jest.fn()}
      onEditMetricSelection={jest.fn()}
    />,
  );
  try {
    expect(await screen.findByText('121 BPM')).toBeVisible();
    expect(screen.getByText('70 BPM')).toBeVisible();
    await act(() => notifyOverviewHeartRateImportCommitted());
    await begin.promise;
    const authorizedQueries = native.mock.calls.length;
    await act(async () => {
      app.move('background');
      lane.transition('background');
      lane.revoke();
      quiet.resolve('discarded');
    });
    expect(
      screen.getByText('70 BPM', { includeHiddenElements: true }),
    ).toBeTruthy();
    await act(async () => {
      lane.restoreProtection();
      app.move('active');
      lane.transition('active');
    });
    expect(screen.getByText('70 BPM')).toBeVisible();
    expect(ordinary).toHaveBeenCalledTimes(2);
    expect(native).toHaveBeenCalledTimes(authorizedQueries);
    expect(screen.getByText('121 BPM')).toBeVisible();
    expect(screen.queryByTestId(retry)).toBeNull();
  } finally {
    quiet.resolve('discarded');
    owner = false;
    await view.unmount();
    await lane.close();
    app.restore();
    AppState.currentState = previous;
  }
});
