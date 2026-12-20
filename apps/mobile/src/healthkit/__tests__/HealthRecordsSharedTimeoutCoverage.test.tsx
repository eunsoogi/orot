import { monthChartFixtureWindow as window } from '../testSupport/healthRecordsMonthReadFixture';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import {
  appleDerivedHeartRateCategories,
  type HealthObservationMonthChartLoader,
} from '@orot/storage';
import { t } from '../../i18n';
import { HealthRecordsMonthChartPanel } from '../HealthRecordsMonthChartPanel';

const categories = [
  'blood_pressure',
  'heart_rate',
  ...appleDerivedHeartRateCategories,
  'steps',
  'body_mass',
  'workouts',
  'sleep',
] as const;
test.each(categories)(
  'stock local Records %s takes one typed timeout and offers no explicit Retry',
  async category => {
    const load = jest
      .fn<
        ReturnType<HealthObservationMonthChartLoader>,
        Parameters<HealthObservationMonthChartLoader>
      >()
      .mockRejectedValue('timeout');
    const view = await render(
      <HealthRecordsMonthChartPanel
        category={category}
        load={load}
        window={window}
      />,
    );
    await waitFor(() => {
      const plot = view.getByTestId('health-record-chart-values-' + category);
      expect(JSON.parse(plot.props.children).data.coverage.status).toBe(
        'error',
      );
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(category, window);
    expect(
      view.queryByRole('button', { name: t('healthRecords.retry') }),
    ).toBeNull();
  },
);

test.each(categories)(
  'owned %s month permits exactly one explicit retry',
  async category => {
    const projection =
      category === 'sleep'
        ? { kind: 'sleep' as const, rows: [] }
        : { kind: 'quantity' as const, rows: [] };
    const read = jest
      .fn()
      .mockRejectedValueOnce('timeout')
      .mockResolvedValue(projection);
    const confirm = jest.fn(async () => true);
    const legacy = jest.fn();
    const load = Object.assign(legacy, {
      openOwnedRead: jest.fn(async () => ({
        identity: read,
        current: () => true,
        confirm,
        read,
      })),
    });
    const view = await render(
      <HealthRecordsMonthChartPanel
        category={category}
        load={load}
        window={window}
      />,
    );
    const retry = await view.findByTestId(
      'health-record-chart-retry-' + category,
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    await fireEvent.press(retry);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      const plot = view.getByTestId('health-record-chart-values-' + category);
      expect(JSON.parse(plot.props.children).data.coverage.status).toBe(
        'empty',
      );
    });
    expect(
      view.queryByTestId('health-record-chart-retry-' + category),
    ).toBeNull();
    expect(load.openOwnedRead).toHaveBeenCalledTimes(1);
  },
);

test('month replacement cannot execute the old retained Retry', async () => {
  const read = jest
    .fn()
    .mockRejectedValueOnce('busy')
    .mockResolvedValue({ kind: 'quantity', rows: [] });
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
  await view.rerender(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={{
        fromInclusive: '2026-12-01T00:00:00.000Z',
        toInclusive: '2026-12-31T12:00:00.000Z',
      }}
    />,
  );
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await fireEvent.press(retry);
  expect(read).toHaveBeenCalledTimes(2);
});

test.each([false, true])(
  'deadline does not overlap prior SQL; retired owner=%s',
  async retired => {
    jest.useFakeTimers();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    try {
      let owner = true;
      let complete!: () => void;
      const read = jest
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              complete = () => resolve({ kind: 'quantity', rows: [] });
            }),
        )
        .mockResolvedValue({ kind: 'quantity', rows: [] });
      const load = Object.assign(jest.fn(), {
        openOwnedRead: jest.fn(async () => ({
          identity: read,
          current: () => owner,
          confirm: async () => owner,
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
      expect(read).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTime(35_000));
      const retry = await view.findByTestId('health-record-chart-retry-steps');
      await fireEvent.press(retry);
      await fireEvent.press(retry);
      expect(read).toHaveBeenCalledTimes(1);
      owner = !retired;
      await act(async () => complete());
      expect(read).toHaveBeenCalledTimes(retired ? 1 : 2);
      await view.unmount();
    } finally {
      AppState.currentState = phase;
      jest.useRealTimers();
    }
  },
);

test('settled empty chart survives application switch without starting a read', async () => {
  const read = jest.fn(async () => ({ kind: 'quantity' as const, rows: [] }));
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
  const coverage = () =>
    JSON.parse(
      view.getByTestId('health-record-chart-values-steps').props.children,
    ).data.coverage.status;
  await waitFor(() => expect(coverage()).toBe('empty'));
  for (const phase of ['background', 'active'] as const) {
    await act(async () => {
      AppState.currentState = phase;
      DeviceEventEmitter.emit('appStateDidChange', { app_state: phase });
    });
    expect(coverage()).toBe('empty');
    expect(read).toHaveBeenCalledTimes(1);
  }
});
