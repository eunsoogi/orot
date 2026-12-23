import type { OverviewComparisonSourceReader } from '../overviewComparisonSource';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { t } from '../../../i18n';
import { NavigationRouteAdapter } from '../../../navigation/NavigationRouteAdapter';
import { useNavigationRouteScrollPosition } from '../../../navigation/NavigationRouteScrollView';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../../navigation/navigationController';
import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from '../../appNavigationRoute';
import { OverviewCompactChanges } from '../OverviewCompactChanges';
import { OverviewRecentChangesRoute } from '../OverviewRecentChangesRoute';
import type { OverviewMetricChoice } from '../metricSelection';
import { createComparedMetric } from './overviewMetricLayoutFixtures';
import type { RecentChangesMetricMap } from '../overviewRecentChangesSnapshot';
import {
  createOverviewRecentChangesRegistration,
  OverviewRecentChangesOpen,
  OverviewRecentChangesRegistration,
} from '../overviewRecentChangesRegistration';
import { captureOverviewAppState } from './overviewHeartForegroundFixture';
import { registerOverviewNativeSceneFixture } from './overviewNativeSceneFixture';

export function registerRecentChangesScene() {
  const scene = registerOverviewNativeSceneFixture();
  const initial = AppState.currentState;
  let app: ReturnType<typeof captureOverviewAppState>;
  beforeEach(() => {
    app = captureOverviewAppState();
    app.move('active');
  });
  afterEach(() => {
    app.restore();
    AppState.currentState = initial;
  });
  return {
    move: (phase: 'inactive' | 'background' | 'active') => app.move(phase),
    lock: () => scene().lock(),
    unlock: () => scene().unlock(),
  };
}

export const weeklySleep = createComparedMetric('sleep', 7, 7);

/** Exercise the real section, owned navigation stack, scroll hosts and native
 * event subscriptions. Only the existing permission probe and data are synthetic. */
export async function mountRecentChanges(
  metrics: RecentChangesMetricMap = { sleep: weeklySleep },
  selected: readonly OverviewMetricChoice[] = ['sleep'],
  available = true,
  readSource?: OverviewComparisonSourceReader,
) {
  const controller = createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
  const origin = controller.getSnapshot().currentRoute;
  const confirmAvailable = jest.fn(async () => true);
  const owner = createOverviewRecentChangesRegistration(
    controller,
    () => ({
      ...createNativeProtectedDataWitness()!,
      confirmAvailable,
    }),
    readSource,
  );
  let scroll: ReturnType<typeof useNavigationRouteScrollPosition> = null;
  function Section() {
    const position = useNavigationRouteScrollPosition();
    useEffect(() => {
      scroll = position;
      return () => {
        scroll = null;
      };
    }, [position]);
    return (
      <OverviewRecentChangesOpen.Provider
        value={(snapshot, current) => {
          owner.open(origin, snapshot, current);
        }}
      >
        <OverviewCompactChanges
          available={available}
          selected={selected}
          metrics={metrics}
        />
      </OverviewRecentChangesOpen.Provider>
    );
  }
  function Host() {
    useEffect(() => owner.clear, []);
    return (
      <OverviewRecentChangesRegistration.Provider value={owner}>
        <NavigationRouteAdapter
          controller={controller}
          contentLayoutOwner={appContentLayoutOwner}
          scrollable={route => appRouteIsScrollable(route, 'overview')}
          rootTabs={route =>
            route.name === 'root'
              ? { activeTab: 'overview', onSelect: jest.fn() }
              : undefined
          }
        >
          {({ route }) =>
            route === origin ? (
              <Section />
            ) : (
              <OverviewRecentChangesRoute route={route} />
            )
          }
        </NavigationRouteAdapter>
      </OverviewRecentChangesRegistration.Provider>
    );
  }
  const view = await render(<Host />);
  return {
    view,
    controller,
    origin,
    owner,
    confirmAvailable,
    captureRootOffset: () => scroll?.capture(),
    open: () =>
      fireEvent.press(
        screen.getByRole('button', { name: t('overview.recentChanges') }),
      ),
    back: () => fireEvent.press(screen.getByTestId('navigation-back')),
  };
}
