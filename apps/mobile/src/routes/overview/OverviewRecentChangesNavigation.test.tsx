import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { t } from '../../i18n';
import { createNavigationController } from '../../navigation/navigationController';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from '../appNavigationRoute';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import {
  createOverviewRecentChangesRegistration,
  OverviewRecentChangesOpen,
  OverviewRecentChangesRegistration,
} from './overviewRecentChangesRegistration';
import { OverviewRecentChangesRoute } from './OverviewRecentChangesRoute';
import type { OverviewMetricProjection } from './metricProjection';

const range = { previousDates: ['2026-01-01'], recentDates: ['2026-01-08'] };
const changed: OverviewMetricProjection = {
  metric: 'sleep',
  unit: 'min',
  source: 'Synthetic source',
  measuredAt: null,
  latest: { date: '2026-01-08', value: 40 },
  timeZone: 'Asia/Seoul',
  days: [],
  comparison: {
    previous: 30,
    recent: 40,
    previousCoverage: 1,
    recentCoverage: 1,
    ...range,
  },
};

async function setup(metric: OverviewMetricProjection, foreground = true) {
  const controller = createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
  const origin = controller.getSnapshot().currentRoute;
  const loss = new Set<() => void>();
  const confirmAvailable = jest.fn(async () => true);
  const owner = createOverviewRecentChangesRegistration(controller, () => ({
    isForeground: () => foreground,
    readAvailability: async () => true,
    confirmAvailable,
    subscribeToLoss: callback => {
      loss.add(callback);
      return () => {
        loss.delete(callback);
      };
    },
  }));
  const metrics = { sleep: metric };
  function Screen() {
    const { currentRoute } = useSyncExternalStore(
      controller.subscribe,
      controller.getSnapshot,
    );
    return (
      <OverviewRecentChangesRegistration.Provider value={owner}>
        {currentRoute === origin ? (
          <OverviewRecentChangesOpen.Provider
            value={(snapshot, current) => {
              void owner.open(origin, snapshot, current);
            }}
          >
            <OverviewCompactChanges
              available
              selected={['sleep']}
              metrics={metrics}
            />
          </OverviewRecentChangesOpen.Provider>
        ) : (
          <OverviewRecentChangesRoute route={currentRoute} />
        )}
      </OverviewRecentChangesRegistration.Provider>
    );
  }
  const view = await render(<Screen />);
  return {
    view,
    controller,
    origin,
    loss,
    confirmAvailable,
    open: () =>
      fireEvent.press(
        screen.getByRole('button', { name: t('overview.recentChanges') }),
      ),
    async back() {
      const stop = controller.registerLeaveGuard(
        controller.getSnapshot().currentRoute.key,
        () => true,
      );
      await act(async () => {
        expect(await controller.requestBack()).toBe(true);
      });
      stop();
    },
  };
}

test('the existing tile opens the ready snapshot once and returns to the same route', async () => {
  const host = await setup(changed);
  const tile = screen.getByRole('button', {
    name: t('overview.recentChanges'),
  });
  expect(tile).toHaveProp('testID', 'overview-recent-changes-section');
  await act(async () => {
    await Promise.all([host.open(), host.open()]);
  });
  expect(host.confirmAvailable).toHaveBeenCalledTimes(1);
  expect(host.controller.getSnapshot().routes).toHaveLength(2);
  expect(screen.getByTestId('overview-recent-changes-period')).toBeVisible();
  expect(
    screen.getByTestId('overview-recent-changes-detail'),
  ).toHaveTextContent(/10분/);
  await host.back();
  expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
  expect(host.loss.size).toBe(0);
  expect(screen.getByTestId('overview-recent-changes-section')).toBeVisible();
  await host.view.unmount();
});

test('settled unchanged data is empty, never a fabricated period', async () => {
  const comparison = { ...changed.comparison!, recent: 30 };
  const host = await setup({ ...changed, comparison });
  await host.open();
  expect(
    await screen.findByText(t('overview.recentChangesEmpty')),
  ).toBeVisible();
  expect(screen.queryByTestId('overview-recent-changes-period')).toBeNull();
  await host.back();
  await host.view.unmount();
});

test('current protected data is cleared on retirement, and locked owners cannot open', async () => {
  const host = await setup(changed);
  await host.open();
  expect(
    await screen.findByTestId('overview-recent-changes-period'),
  ).toBeVisible();
  await act(async () => {
    for (const callback of [...host.loss]) callback();
  });
  expect(screen.queryByTestId('overview-recent-changes-period')).toBeNull();
  expect(
    screen.getByText(t('overview.recentChangesUnavailable')),
  ).toBeVisible();
  await host.back();
  await host.view.unmount();

  const locked = await setup(changed, false);
  await locked.open();
  expect(locked.controller.getSnapshot().currentRoute).toBe(locked.origin);
  expect(locked.confirmAvailable).not.toHaveBeenCalled();
  await locked.view.unmount();
});
