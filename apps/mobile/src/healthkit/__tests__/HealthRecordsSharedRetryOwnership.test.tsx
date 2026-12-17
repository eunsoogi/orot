import { monthChartFixtureWindow as window } from '../testSupport/healthRecordsMonthReadFixture';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { HealthRecordsMonthChartPanel } from '../HealthRecordsMonthChartPanel';
import type { OwnedHealthMonthChart } from '../ownedHealthMonthChart';

test.each([false, true])(
  'bounded owner acquisition cannot expose Retry or dispatch after timeout (reject=%s)',
  async lateReject => {
    jest.useFakeTimers();
    try {
      let release!: () => void;
      const read = jest.fn();
      const load = Object.assign(jest.fn(), {
        openOwnedRead: jest.fn(
          () =>
            new Promise<OwnedHealthMonthChart>((resolve, reject) => {
              release = () =>
                lateReject
                  ? reject('busy')
                  : resolve({
                      identity: read,
                      current: () => true,
                      confirm: async () => true,
                      read,
                    });
            }),
        ),
      });
      const view = await render(
        <HealthRecordsMonthChartPanel
          category="steps"
          load={load}
          window={window}
        />,
      );
      await act(async () => jest.advanceTimersByTime(15_000));
      const plot = () =>
        JSON.parse(
          view.getByTestId('health-record-chart-values-steps').props.children,
        ).data;
      expect(plot().coverage.status).toBe('error');
      expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
      await act(async () => release());
      expect(plot().coverage.status).toBe('error');
      expect(read).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  },
);

test('same date refresh cannot retain another repository’s chart when new read is unavailable', async () => {
  const previous = {};
  const replacement = {};
  let current = previous;
  const read = jest
    .fn()
    .mockResolvedValueOnce({
      kind: 'quantity',
      rows: [
        {
          effectiveAt: '2026-11-08T12:00:00.000Z',
          concept: 'step_count',
          unit: 'count',
          source: '["imported","healthkit","synthetic","watch"]',
          sampleCount: 1,
          min: 20,
          max: 20,
          mean: 20,
          sum: 20,
        },
      ],
    })
    .mockRejectedValueOnce('denied');
  const load = Object.assign(jest.fn(), {
    openOwnedRead: jest.fn(async () => {
      const identity = current;
      return {
        identity,
        current: () => current === identity,
        confirm: async () => current === identity,
        read,
      };
    }),
  });
  const view = await render(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={window}
    />,
  );
  const plot = () =>
    JSON.parse(
      view.getByTestId('health-record-chart-values-steps').props.children,
    ).data;
  await waitFor(() => expect(plot().series[0]?.points[0]?.value).toBe(20));
  current = replacement;
  await view.rerender(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={window}
      refreshRevision={1}
    />,
  );
  await waitFor(() => expect(plot().coverage.status).toBe('error'));
  expect(plot().series).toEqual([]);
  expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
});

test('a real native protected-data loss removes the button; AppState alone does not', async () => {
  let emit!: (event: ConversationExecutionEvent) => void;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe(listener) {
      emit = listener;
      return () => {};
    },
  });
  const read = jest.fn().mockRejectedValue('busy');
  const load = Object.assign(jest.fn(), {
    openOwnedRead: jest.fn(async () => ({
      identity: read,
      current: () => true,
      confirm: async () => true,
      read,
    })),
  });
  const view = await render(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={window}
    />,
  );
  const retry = await view.findByTestId('health-record-chart-retry-steps');
  await act(async () => {
    AppState.currentState = 'background';
    DeviceEventEmitter.emit('appStateDidChange', { app_state: 'background' });
  });
  expect(view.queryByTestId('health-record-chart-retry-steps')).not.toBeNull();
  await act(async () => emit({ kind: 'protectedData', available: false }));
  expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
  AppState.currentState = 'active';
  await fireEvent.press(retry);
  expect(read).toHaveBeenCalledTimes(1);
});

test('an explicit Retry has a separate protection-proof deadline and does not admit a late result', async () => {
  jest.useFakeTimers();
  try {
    let prove!: (allowed: boolean) => void;
    const confirm = jest.fn(
      () =>
        new Promise<boolean>(resolve => {
          prove = resolve;
        }),
    );
    const read = jest.fn().mockRejectedValueOnce('busy');
    const load = Object.assign(jest.fn(), {
      openOwnedRead: jest.fn(async () => ({
        identity: read,
        current: () => true,
        confirm,
        read,
      })),
    });
    const view = await render(
      <HealthRecordsMonthChartPanel
        category="steps"
        load={load}
        window={window}
      />,
    );
    const retry = await view.findByTestId('health-record-chart-retry-steps');
    expect(confirm).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(15_000));
    expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
    const plot = view.getByTestId('health-record-chart-values-steps');
    expect(JSON.parse(plot.props.children).data.coverage.status).toBe('error');
    await act(async () => prove(true));
    expect(read).toHaveBeenCalledTimes(1);
    expect(load.openOwnedRead).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});
