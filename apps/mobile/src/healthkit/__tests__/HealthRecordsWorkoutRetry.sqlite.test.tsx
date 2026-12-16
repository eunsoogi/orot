import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

const loader: HealthObservationPageLoader = Object.assign(
  jest.fn(async () => ({ records: [], nextCursor: null })),
  { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
);
const chart = () =>
  within(screen.getByTestId('health-records-workout-month-heart-rate'));
const retry = 'health-records-workout-heart-rate-retry';
const unavailable = /운동과 연결된 심박수를 확인할 수 없어요/;
let mockRetryPress: (() => void) | undefined;
jest.mock('../../layout/AppButton', () => {
  const shared = jest.requireActual<typeof import('../../layout/AppButton')>(
    '../../layout/AppButton',
  );
  return {
    AppButton: (props: Parameters<typeof shared.AppButton>[0]) => {
      if (props.testID === 'health-records-workout-heart-rate-retry') {
        const press = props.onPress;
        mockRetryPress = press
          ? () => press({} as Parameters<typeof press>[0])
          : undefined;
      }
      return <shared.AppButton {...props} />;
    },
  };
});

async function openWorkoutFilter() {
  const view = await renderWithRootSafeArea(
    <HealthRecordsLibraryScreen
      loadObservations={loader}
      onBack={jest.fn()}
      onOpenHealthImport={jest.fn()}
      onOpenDetail={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('health-record-filter-workouts'));
  return view;
}

test('a typed native busy reply permits one explicit same-cohort recovery through Records', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup();
  const query = lane.queryWorkoutPeriodHeartRate;
  query.mockImplementationOnce(async request => ({
    ...resultFor(request),
    status: 'unavailable',
    reason: 'busy',
  }));
  try {
    const view = await openWorkoutFilter();
    expect(await chart().findByText(unavailable)).toBeVisible();
    const action = chart().getByTestId(retry);
    expect(query).toHaveBeenCalledTimes(1);
    await fireEvent.press(action);
    expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]![0]).toMatchObject({
      ...query.mock.calls[0]![0],
      callId: expect.any(String),
    });
    expect(chart().queryByTestId(retry)).toBeNull();
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    await lane.close();
    AppState.currentState = prior;
  }
});

test.each([
  'refusal',
  'exception',
  'repeatedBusy',
  'lock',
  'clear',
  'ownerChanged',
  'cohortChanged',
] as const)(
  'Records does not retry unauthorized or exhausted native workout reads: %s',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const query = lane.queryWorkoutPeriodHeartRate;
    if (mode === 'exception') query.mockRejectedValueOnce(new Error('bridge'));
    else
      query.mockImplementationOnce(async request => ({
        ...resultFor(request),
        status: 'unavailable',
        reason: mode === 'refusal' ? 'denied' : 'busy',
      }));
    try {
      const view = await openWorkoutFilter();
      expect(await chart().findByText(unavailable)).toBeVisible();
      if (mode === 'lock') {
        await act(() => lane.revoke());
        await fireEvent.press(chart().getByTestId(retry));
        await act(() => lane.restoreProtection());
      } else if (mode === 'clear') {
        expect(chart().getByTestId(retry)).toBeVisible();
        const stale = mockRetryPress!;
        await act(() => notifyLocalDataCleared());
        await act(stale);
      } else if (mode === 'ownerChanged' || mode === 'cohortChanged') {
        if (mode === 'ownerChanged') lane.replaceOwner();
        else {
          // A committed SQLite membership change without a route notification
          // must be caught by scoped reproof, not just event invalidation.
          await act(() =>
            lane.repository.delete('health_observation', lane.second.id),
          );
        }
        await fireEvent.press(chart().getByTestId(retry));
        expect(await chart().findByText(unavailable)).toBeVisible();
        expect(chart().queryByTestId(retry)).toBeNull();
      } else if (mode === 'repeatedBusy') {
        query.mockImplementationOnce(async request => ({
          ...resultFor(request),
          status: 'unavailable',
          reason: 'busy',
        }));
        await fireEvent.press(chart().getByTestId(retry));
        await waitFor(() => expect(chart().queryByTestId(retry)).toBeNull());
        expect(await chart().findByText(unavailable)).toBeVisible();
      } else expect(chart().queryByTestId(retry)).toBeNull();
      expect(query).toHaveBeenCalledTimes(mode === 'repeatedBusy' ? 2 : 1);
      expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      await lane.close();
      AppState.currentState = prior;
    }
  },
);

test('unlock does not revive a consumed Retry whose native read was interrupted by lock', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup();
  const query = lane.queryWorkoutPeriodHeartRate;
  let finish: (() => void) | undefined;
  query
    .mockImplementationOnce(async request => ({
      ...resultFor(request),
      status: 'unavailable',
      reason: 'timeout',
    }))
    .mockImplementationOnce(
      request =>
        new Promise(resolve => {
          finish = () => resolve(resultFor(request));
        }),
    );
  try {
    const view = await openWorkoutFilter();
    await fireEvent.press(await chart().findByTestId(retry));
    await waitFor(() => expect(finish).toBeDefined());
    await act(() => lane.revoke());
    await act(() => lane.restoreProtection());
    await act(async () => finish?.());
    expect(query).toHaveBeenCalledTimes(2);
    expect(chart().queryByTestId(retry)).toBeNull();
    expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
    await view.unmount();
  } finally {
    finish?.();
    await lane.close();
    AppState.currentState = prior;
  }
});

test.each(['native', 'finalProof'] as const)(
  'a silent real SQLite membership deletion while Retry is awaiting %s prevents publication',
  async phase => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const query = lane.queryWorkoutPeriodHeartRate;
    query.mockImplementationOnce(async request => ({
      ...resultFor(request),
      status: 'unavailable',
      reason: 'busy',
    }));
    const native = lane.holdNativeQuery();
    let finalProof:
      ReturnType<typeof lane.holdFirstProtectionProbe> | undefined;
    try {
      const view = await openWorkoutFilter();
      await fireEvent.press(await chart().findByTestId(retry));
      await act(async () => native.entered);
      if (phase === 'finalProof') {
        finalProof = lane.holdFirstProtectionProbe();
        await act(async () => native.release(true));
        await act(async () => finalProof?.entered);
      }
      // Only the guarded SQLite transaction changes. No event can mask whether
      // the final route actually bound the commit to the admitted cohort.
      await act(() =>
        lane.repository.delete('health_observation', lane.second.id),
      );
      if (phase === 'finalProof')
        await act(async () => finalProof?.release(true));
      else await act(async () => native.release(true));
      expect(await chart().findByText(unavailable)).toBeVisible();
      expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
      expect(chart().queryByTestId(retry)).toBeNull();
      expect(query).toHaveBeenCalledTimes(2);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      native.release(true);
      finalProof?.release(true);
      await lane.close();
      AppState.currentState = prior;
    }
  },
);
