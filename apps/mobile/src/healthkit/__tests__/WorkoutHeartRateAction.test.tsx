import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import {
  captureDisplayTransitions,
  captureEnabledButton,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { HealthRecordsDetailRecordRow } from '../HealthRecordsDetailRecordRow';
import { WorkoutHeartRateAction } from '../WorkoutHeartRateAction';
import {
  workoutId,
  check,
  summary,
  associated,
  protectedDataAvailable,
  fixture,
  bridge,
} from '../testSupport/workoutHeartRateFixture';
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

test('keeps the confirmed workout summary and button through switching and lock without a new query', async () => {
  const { queryWorkoutHeartRate } = bridge();
  const app = captureDisplayTransitions();
  try {
    const observation = fixture();
    const row = { kind: 'observation', observation } as const;
    const commits = monitorDisplayCommits(
      <HealthRecordsDetailRecordRow row={row} index={0} />,
    );
    await render(commits.tree);
    const getAction = () => screen.getByRole('button', { name: check });
    const action = getAction();
    await fireEvent.press(action);
    const result = await screen.findByText(summary);
    const stale = mockWorkoutPress!;
    expect(stale).toBeDefined();
    const checkButton = captureEnabledButton(getAction);
    const expectSame = () => {
      expect(screen.getByText(summary)).toBe(result);
      expect(result).toBeVisible();
      checkButton();
      expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
      expect(protectedDataAvailable).toHaveBeenCalledTimes(2);
    };
    commits.watch(expectSame);
    await exerciseDisplayTransitions(app, expectSame);
    expect(commits.stop()).toBeGreaterThan(0);
    expect(mockWorkoutPress).not.toBe(stale);
    await act(stale);
    expectSame();
    await act(() => app.move('inactive'));
    await fireEvent.press(action);
    await act(() => {
      app.move('active');
      app.lock();
    });
    await fireEvent.press(action);
    await act(() => app.unlock());
    expect(screen.getByText(summary)).toBe(result);
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    protectedDataAvailable.mockResolvedValueOnce(false);
    await fireEvent.press(action);
    expect(screen.getByText(summary)).toBe(result);
    expect(
      await screen.findByText(/이 운동에 연결된 심박수를 확인할 수 없어요/u),
    ).toBeVisible();
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    await act(() => app.lock());
    const removed = new Set([observation.id]);
    await act(() => notifyLocalSourceDeleted('healthkit', removed));
    expect(screen.queryByText(summary)).toBeNull();
  } finally {
    app.restore();
  }
});

test('only an unfinished workout read resumes after both unlock and activation', async () => {
  const { queryWorkoutHeartRate } = bridge();
  let release!: (value: unknown) => void;
  queryWorkoutHeartRate.mockReturnValueOnce(
    new Promise(resolve => {
      release = resolve;
    }),
  );
  const app = captureDisplayTransitions();
  try {
    await render(
      <WorkoutHeartRateAction recordId="workout" workoutId={workoutId} />,
    );
    await fireEvent.press(screen.getByRole('button', { name: check }));
    await act(() => {
      app.move('inactive');
      app.lock();
      app.move('active');
    });
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(1);
    await act(async () => app.unlock());
    expect(await screen.findByText(summary)).toBeVisible();
    await act(async () => release({ status: 'notAvailable' }));
    expect(screen.getByText(summary)).toBeVisible();
    expect(queryWorkoutHeartRate).toHaveBeenCalledTimes(2);
  } finally {
    app.restore();
  }
});
