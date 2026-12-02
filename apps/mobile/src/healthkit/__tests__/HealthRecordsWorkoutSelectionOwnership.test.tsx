import { AppState } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { ChartPlot } from '../../ui/charts';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../ui/charts', () => ({
  ...jest.requireActual('../../ui/charts'),
  ChartPlot: jest.fn(() => null),
}));

const chart = jest.mocked(ChartPlot);

test('each new Workout selection retires the previous protected reading and ignores a late result', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup();
  const loader: HealthObservationPageLoader = Object.assign(
    jest.fn(async () => ({ records: [], nextCursor: null })),
    { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
  );
  const query = lane.queryWorkoutPeriodHeartRate;
  const snapshot = (request: Parameters<typeof query>[0], mean: number) => ({
    ...resultFor(request),
    mean,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    days: [
      {
        date: new Intl.DateTimeFormat('sv-SE', {
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }).format(new Date(Date.parse(request.fromInclusive) + 10_000)),
        sampleCount: 5,
        minimum: 60,
        mean,
        maximum: 180,
      },
    ],
  });
  let finishRetired!: () => void;
  let failCurrent!: (reason: Error) => void;
  query
    .mockImplementationOnce(async request => snapshot(request, 120))
    .mockImplementationOnce(
      request =>
        new Promise(resolve => {
          finishRetired = () => resolve(snapshot(request, 133));
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failCurrent = reject;
        }),
    )
    .mockImplementationOnce(async request => snapshot(request, 145));

  try {
    const view = await renderWithRootSafeArea(
      <HealthRecordsLibraryScreen
        loadObservations={loader}
        onBack={jest.fn()}
        onOpenHealthImport={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    const select = (category: string) =>
      fireEvent.press(screen.getByTestId('health-record-filter-' + category));
    const state = () =>
      screen.getByTestId('health-records-workout-month-heart-rate');
    const previous = /(?:120|133) BPM/;
    const emitted = (mean: number) =>
      chart.mock.calls
        .filter(
          ([props]) =>
            props.testID === 'health-records-workout-heart-rate-chart',
        )
        .some(([props]) =>
          props.data.series.some(series =>
            series.points.some(point => point.value === mean),
          ),
        );

    await select('workouts');
    await waitFor(() => expect(screen.getByLabelText(/120 BPM/)).toBeTruthy());
    expect(emitted(120)).toBe(true);
    await select('heart_rate');
    expect(
      screen.queryByTestId('health-records-workout-month-heart-rate'),
    ).toBeNull();

    chart.mockClear();
    await select('workouts');
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(state()).toHaveTextContent(/불러오는 중/);
    expect(screen.queryByLabelText(previous)).toBeNull();
    expect(emitted(120)).toBe(false);

    // Finish the read for a retired selection while a different selection owns the surface.
    const retiredCall = query.mock.calls[1]?.[0];
    await select('heart_rate');
    await select('workouts');
    await waitFor(() => expect(query).toHaveBeenCalledTimes(3));
    expect(query.mock.calls[2]?.[0].callId).not.toBe(retiredCall?.callId);
    expect(lane.cancelWorkoutPeriodHeartRate).toHaveBeenCalledWith(
      retiredCall?.callId,
    );
    await act(() => finishRetired());
    expect(state()).toHaveTextContent(/불러오는 중/);
    expect(screen.queryByLabelText(previous)).toBeNull();
    expect(emitted(133)).toBe(false);

    await act(() =>
      failCurrent(new Error('Synthetic protected workout read failed')),
    );
    await waitFor(() =>
      expect(state()).toHaveTextContent(
        /운동과 연결된 심박수를 확인할 수 없어요/,
      ),
    );
    expect(state()).not.toHaveTextContent(/표시할 운동 심박수 기록이 없어요/);
    expect(screen.queryByLabelText(previous)).toBeNull();
    expect(emitted(120) || emitted(133)).toBe(false);

    await select('heart_rate');
    await select('workouts');
    await waitFor(() => expect(screen.getByLabelText(/145 BPM/)).toBeTruthy());
    expect(emitted(145)).toBe(true);
    expect(query).toHaveBeenCalledTimes(4);
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    AppState.currentState = prior;
    lane.close();
  }
});
