import {
  displayedStepValue,
  installProtection,
  monthChartFixtureWindow as window,
  stepChart,
} from '../testSupport/healthRecordsMonthReadFixture';
import { act, render, waitFor } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { HealthRecordsMonthChartPanel } from '../HealthRecordsMonthChartPanel';
import {
  closedHealthMonthChartProtection,
  type OwnedHealthMonthChart,
} from '../ownedHealthMonthChart';

test.each(['acquisition', 'sql'] as const)(
  'genuine unlock resumes one unfinished ordinary chart without reviving %s',
  async heldPhase => {
    const protection = installProtection();
    const acquisition = deferred<OwnedHealthMonthChart>();
    const sql = deferred<ReturnType<typeof stepChart>>();
    const read = jest.fn(async () => stepChart(52));
    const retiredRead = jest.fn(() => sql.promise);
    const lease = (
      lookup: OwnedHealthMonthChart['read'],
    ): OwnedHealthMonthChart => ({
      identity: lookup,
      current: () => true,
      confirm: async (current: () => boolean) => current(),
      read: lookup,
    });
    const openOwnedRead = jest
      .fn(async () => lease(read))
      .mockImplementationOnce(async () =>
        heldPhase === 'acquisition' ? acquisition.promise : lease(retiredRead),
      );
    const load = Object.assign(jest.fn(), { openOwnedRead });
    const view = await render(
      <HealthRecordsMonthChartPanel
        category="steps"
        load={load}
        window={window}
      />,
    );
    try {
      expect(openOwnedRead).toHaveBeenCalledTimes(1);
      if (heldPhase === 'sql') expect(retiredRead).toHaveBeenCalledTimes(1);
      await protection(false);
      for (const state of ['background', 'active'] as const) {
        await act(async () => {
          AppState.currentState = state;
          DeviceEventEmitter.emit('appStateDidChange', { app_state: state });
        });
      }
      expect(openOwnedRead).toHaveBeenCalledTimes(1);
      await protection(true);
      if (heldPhase === 'sql') {
        expect(openOwnedRead).toHaveBeenCalledTimes(1);
        await act(async () => sql.resolve(stepChart(7)));
      } else {
        await act(async () => acquisition.resolve(lease(retiredRead)));
        expect(retiredRead).not.toHaveBeenCalled();
      }
      await waitFor(() => expect(displayedStepValue(view)).toBe(52));
      await protection(true);
      expect(openOwnedRead).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(1);
      expect(load).not.toHaveBeenCalled();
      expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
    } finally {
      await view.unmount();
    }
  },
);

test('a settled chart stays visible on protection changes without a reload', async () => {
  const protection = installProtection();
  const read = jest.fn(async () => stepChart(52));
  const openOwnedRead = jest.fn(async () => ({
    identity: read,
    current: () => true,
    confirm: async (current: () => boolean) => current(),
    read,
  }));
  const load = Object.assign(jest.fn(), { openOwnedRead });
  const view = await render(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={window}
    />,
  );
  try {
    await waitFor(() => expect(displayedStepValue(view)).toBe(52));
    await protection(false);
    expect(displayedStepValue(view)).toBe(52);
    await protection(true);
    expect(displayedStepValue(view)).toBe(52);
    expect(openOwnedRead).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});

test.each(['after-proof', 'during-proof'] as const)(
  'a first read started already locked resumes once on real unlock (%s)',
  async order => {
    const protection = installProtection();
    const read = jest.fn(async () => stepChart(52));
    const closed = deferred<typeof closedHealthMonthChartProtection>();
    const openOwnedRead = jest
      .fn(
        async (): Promise<
          OwnedHealthMonthChart | typeof closedHealthMonthChartProtection
        > => ({
          identity: read,
          current: () => true,
          confirm: async (current: () => boolean) => current(),
          read,
        }),
      )
      .mockImplementationOnce(async () =>
        order === 'during-proof'
          ? closed.promise
          : closedHealthMonthChartProtection,
      );
    const load = Object.assign(jest.fn(), { openOwnedRead });
    const view = await render(
      <HealthRecordsMonthChartPanel
        category="steps"
        load={load}
        window={window}
      />,
    );
    try {
      expect(openOwnedRead).toHaveBeenCalledTimes(1);
      await act(async () => {
        DeviceEventEmitter.emit('appStateDidChange', { app_state: 'active' });
      });
      expect(openOwnedRead).toHaveBeenCalledTimes(1);
      expect(read).not.toHaveBeenCalled();
      await protection(true);
      if (order === 'during-proof') {
        expect(openOwnedRead).toHaveBeenCalledTimes(1);
        await act(async () => closed.resolve(closedHealthMonthChartProtection));
      }
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await protection(true);
      expect(openOwnedRead).toHaveBeenCalledTimes(2);
      expect(load).not.toHaveBeenCalled();
      expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
    } finally {
      await view.unmount();
    }
  },
);

test('an unwitnessed protected setup miss never replays on an availability event', async () => {
  const protection = installProtection();
  const openOwnedRead = jest.fn(async () => undefined);
  const load = Object.assign(jest.fn(), { openOwnedRead });
  const view = await render(
    <HealthRecordsMonthChartPanel
      category="steps"
      load={load}
      window={window}
    />,
  );
  try {
    await protection(true);
    expect(openOwnedRead).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(view.queryByTestId('health-record-chart-retry-steps')).toBeNull();
  } finally {
    await view.unmount();
  }
});

test.each([
  'closed-revision',
  'open-revision',
  'new-date',
  'new-repository',
  'unmount',
] as const)(
  'drains only an interrupted current repository in the same chart scope (%s)',
  async scenario => {
    const protection = installProtection();
    const held = deferred<ReturnType<typeof stepChart>>();
    const original = {};
    let identity = original;
    const read = jest
      .fn(async () => stepChart(52))
      .mockImplementationOnce(() => held.promise);
    const load = Object.assign(jest.fn(), {
      openOwnedRead: async () => {
        const captured = identity;
        return {
          identity: captured,
          current: () => identity === captured,
          confirm: async (current: () => boolean) =>
            identity === captured && current(),
          read,
        };
      },
    });
    const chart = (revision = 0, shiftWindow = false) => (
      <HealthRecordsMonthChartPanel
        category="steps"
        load={load}
        refreshRevision={revision}
        window={
          shiftWindow
            ? { ...window, toInclusive: '2026-11-30T12:00:02.000Z' }
            : window
        }
      />
    );
    const view = await render(chart());
    let mounted = true;
    try {
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await protection(false);
      if (scenario === 'closed-revision') await view.rerender(chart(1, true));
      if (scenario === 'new-date') await view.rerender(chart(0, true));
      if (scenario === 'new-repository') identity = {};
      if (scenario === 'unmount') {
        await view.unmount();
        mounted = false;
      }
      await protection(true);
      if (scenario === 'open-revision') await view.rerender(chart(1, true));
      const independent =
        scenario === 'new-date' || scenario === 'new-repository';
      expect(read).toHaveBeenCalledTimes(independent ? 2 : 1);
      await act(async () => held.resolve(stepChart(7)));
      expect(read).toHaveBeenCalledTimes(mounted ? 2 : 1);
      if (mounted)
        await waitFor(() => expect(displayedStepValue(view)).toBe(52));
      expect(load).not.toHaveBeenCalled();
    } finally {
      held.resolve(stepChart(7));
      if (mounted) await view.unmount();
    }
  },
);
