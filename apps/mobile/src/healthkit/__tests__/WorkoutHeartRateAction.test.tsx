import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { HealthRecordsDetailRecordRow } from '../HealthRecordsDetailRecordRow';
import { WorkoutHeartRateAction } from '../WorkoutHeartRateAction';
import { healthKitSample } from '../commonObservations/testSupport';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';

let mockWorkoutPress: (() => void) | undefined;
jest.mock('../../layout/AppButton', () => {
  const base = jest.requireActual<typeof import('../../layout/AppButton')>(
    '../../layout/AppButton',
  );
  return {
    AppButton: (props: Parameters<typeof base.AppButton>[0]) => {
      const press = props.onPress;
      mockWorkoutPress = press
        ? () => press({} as Parameters<typeof press>[0])
        : undefined;
      return <base.AppButton {...props} />;
    },
  };
});
const workoutId = 'B09CB262-D06E-485C-A600-BEEA45828A97';
const check = '운동에 연결된 심박수 확인';
const summary = '운동 시간 안의 연결 심박수: 평균 81 BPM, 범위 61–122 BPM';
const original = NativeModules.HealthKitModule;
const originalExecution = NativeModules.ConversationExecutionModule;
const originalPhase = AppState.currentState;
const associated = {
  status: 'available',
  minimum: 61.99,
  mean: 81.99,
  maximum: 122.99,
};
function fixture() {
  const sample = healthKitSample('workouts', { id: workoutId });
  const mapped = mapCommonObservationSample('workouts', sample);
  if (mapped.status !== 'mapped')
    throw new Error('Expected a synthetic workout');
  return toCommonObservationRecord(
    mapped.observation,
    '2026-10-04T12:00:00.000Z',
  );
}
function bridge(result: unknown = associated) {
  const queryWorkoutHeartRate = jest.fn(async (_id: string) => result);
  const requestReadAuthorizations = jest.fn();
  const querySamples = jest.fn();
  NativeModules.HealthKitModule = {
    queryWorkoutHeartRate,
    requestReadAuthorizations,
    querySamples,
  };
  return { queryWorkoutHeartRate, requestReadAuthorizations, querySamples };
}

beforeEach(() => {
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => true),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
});
afterEach(() => {
  NativeModules.HealthKitModule = original;
  NativeModules.ConversationExecutionModule = originalExecution;
  AppState.currentState = originalPhase;
});

test('does not reactivate a captured callback when the original owner returns', async () => {
  const { queryWorkoutHeartRate } = bridge();
  const row = (id: string) => (
    <WorkoutHeartRateAction recordId={id} workoutId={id} />
  );
  const view = await render(row(workoutId));
  const stale = mockWorkoutPress!;
  await view.rerender(row('A09CB262-D06E-485C-A600-BEEA45828A97'));
  await view.rerender(row(workoutId));
  await act(stale);
  expect(queryWorkoutHeartRate).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: check }));
  expect(await screen.findByText(summary)).toBeTruthy();
  expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
});

test('reads only the selected imported workout after its explicit action and never prompts', async () => {
  const { queryWorkoutHeartRate, requestReadAuthorizations, querySamples } =
    bridge();
  const observation = fixture();
  await render(
    <HealthRecordsDetailRecordRow
      row={{ kind: 'observation', observation }}
      index={0}
    />,
  );
  expect(queryWorkoutHeartRate).not.toHaveBeenCalled();
  expect(screen.queryByText(summary)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: check }));
  expect(await screen.findByText(summary)).toBeTruthy();
  expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
  expect(queryWorkoutHeartRate).toHaveBeenCalledWith(workoutId);
  expect(requestReadAuthorizations).not.toHaveBeenCalled();
  expect(querySamples).not.toHaveBeenCalled(); // No generic time-window query.
});

test('does not attach a native action to a forged local key even if the source UUID is valid', async () => {
  const { queryWorkoutHeartRate } = bridge();
  const observation = { ...fixture(), id: 'unrelated-local-workout' };
  await render(
    <HealthRecordsDetailRecordRow
      row={{ kind: 'observation', observation }}
      index={0}
    />,
  );
  expect(screen.queryByRole('button', { name: check })).toBeNull();
  expect(queryWorkoutHeartRate).not.toHaveBeenCalled();
});

test.each([
  [
    { status: 'notAvailable' },
    '이 운동에 연결된 심박수를 확인할 수 없어요. 건강 데이터 읽기 설정을 확인해 주세요.',
  ],
  [
    { status: 'available', minimum: 0, mean: 0, maximum: 0 },
    '이 운동의 심박수를 불러오지 못했어요. 다시 시도해 주세요.',
  ],
  [
    { status: 'available', minimum: 98, mean: 55, maximum: 122 },
    '이 운동의 심박수를 불러오지 못했어요. 다시 시도해 주세요.',
  ],
])(
  'never presents missing or invalid statistics as a zero value',
  async (result, message) => {
    bridge(result);
    await render(
      <HealthRecordsDetailRecordRow
        row={{ kind: 'observation', observation: fixture() }}
        index={0}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: check }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(summary)).toBeNull();
  },
);

test.each(['delete', 'clear', 'unmount', 'protectedData'])(
  'ignores a late result after %s',
  async stop => {
    const { queryWorkoutHeartRate } = bridge();
    let release!: (value: typeof associated) => void;
    queryWorkoutHeartRate.mockReturnValue(
      new Promise(resolve => {
        release = resolve;
      }),
    );
    const observation = fixture();
    const view = await render(
      <HealthRecordsDetailRecordRow
        row={{ kind: 'observation', observation }}
        index={0}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: check }));
    await fireEvent.press(screen.getByRole('button', { name: check }));
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    if (stop === 'unmount') await view.unmount();
    else
      await act(() => {
        if (stop === 'clear') notifyLocalDataCleared();
        else if (stop === 'protectedData')
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          });
        else notifyLocalSourceDeleted('healthkit', new Set([observation.id]));
      });
    await act(async () => {
      release(associated);
    });
    await waitFor(() => expect(screen.queryByText(summary)).toBeNull());
    if (stop !== 'protectedData')
      expect(screen.queryByRole('button', { name: check })).toBeNull();
  },
);

test('keeps confirmed workout data through ordinary app switching, without a new query or inactive action', async () => {
  const { queryWorkoutHeartRate } = bridge();
  const observe = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  try {
    await render(
      <HealthRecordsDetailRecordRow
        row={{ kind: 'observation', observation: fixture() }}
        index={0}
      />,
    );
    const action = screen.getByRole('button', { name: check });
    await fireEvent.press(action);
    const result = await screen.findByText(summary);
    const stale = mockWorkoutPress;
    expect(stale).toBeDefined();
    const changes = observe.mock.calls
      .filter(([event]) => event === 'change')
      .map(([, change]) => change);
    expect(changes.length).toBeGreaterThan(0);
    for (const phase of ['inactive', 'background', 'active'] as const) {
      await act(() => {
        AppState.currentState = phase;
        changes.forEach(change => change(phase));
      });
      expect(screen.getByText(summary)).toBe(result);
      if (phase !== 'active') await fireEvent.press(action);
      expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    }
    expect(mockWorkoutPress).not.toBe(stale);
    await act(() => stale?.());
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    expect(
      NativeModules.ConversationExecutionModule.protectedDataAvailable,
    ).toHaveBeenCalledTimes(2);
    await act(() =>
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'protectedData',
        available: false,
      }),
    );
    expect(screen.queryByText(summary)).toBeNull();
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    observe.mockRestore();
  }
});
