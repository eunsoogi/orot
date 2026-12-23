import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import {
  AppState,
  Dimensions,
  StyleSheet,
  View,
  type HostInstance,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { FloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { createNavigationController } from '../../navigation/navigationController';
import * as secureDatabase from '../../storage/secureDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { OverviewConversationScroll } from './OverviewConversationScroll';
import { OverviewDailyReportNativeBody } from './OverviewDailyReportNativeBody';
import { OverviewRemovalRoute } from './OverviewReportRemoval';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { createOverviewDailyPublication } from './overviewDailyPublication';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const profileHeight = 88;
const realDeleteID = 'generated-material-detail-delete';
const headingID = 'overview-analysis-daily-summary-title';
type NativeMeasure = (
  host: HostInstance,
  read: (x: number, y: number, width: number, height: number) => void,
) => void;
async function nativeViewport() {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        hasHinge: false,
        safeAreaInsets: safe,
        windowBounds: frame,
        viewportBounds: frame,
        reservedRegions: [],
        reservedRegionsSupported: true,
        navigationSide: 'bottom',
      },
    },
  );
  await fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
    nativeEvent: { layout: frame },
  });
}
async function measureTitle(width: number, origin = profileHeight) {
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-band'),
    'layout',
    {
      nativeEvent: {
        layout: { x: 0, y: origin, width: frame.width, height: 72 },
      },
    },
  );
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-title'),
    'layout',
    {
      nativeEvent: { layout: { x: 20, y: 20, width, height: 46 } },
    },
  );
}

test('the saved Daily body lends its only title below the retained profile and keeps a reachable fallback when it cannot fit', async () => {
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  const oldWindow = Dimensions.get('window');
  Dimensions.set({ window: { ...oldWindow, ...frame, fontScale: 1 } });
  const time = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const native = View as unknown as {
    prototype: { measureLayout: NativeMeasure };
  };
  let measuredOrigin = profileHeight;
  const measure = jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, read) =>
      read(0, measuredOrigin, frame.width, 72),
    );
  const f = await dailyArtifactFixture();
  const generation = f.services.dailyReport.start(identity, {
    kind: 'reuse_or_generate',
  });
  if (generation.status !== 'started') throw new Error('Fixture seed refused');
  await generation.result;
  const nativeScene = installOverviewNativeSceneFixture({
    encounterProtectedDataGeneration: async () =>
      '00000000-0000-4000-8000-000000000001',
  });
  const database = jest
    .spyOn(secureDatabase, 'isCurrentLocalAgentMemoryDatabase')
    .mockImplementation(owner => owner === f.database);
  const receipt = await f.reportStorage.lookup(
    identity,
    undefined,
    'overview-presentation',
  );
  if (receipt.status !== 'saved') throw new Error('No prior saved receipt');
  const value = receipt;
  const publication = createOverviewDailyPublication();
  type DailyProps = ComponentProps<typeof OverviewDailyReportNativeBody>;
  const lease = {
    current: () => ({ value }),
    subscribe: () => () => {},
    captureActions: () => () => true,
    retire: jest.fn(),
  } as unknown as DailyProps['lease'];
  const snapshot = f.store.getSnapshot();
  const sessionId = snapshot.activeId;
  const props: DailyProps = {
    lease,
    sharedPublication: publication,
    sessionId,
    store: f.store,
    sessionCurrent: () => true,
    isCurrent: () => true,
    confirmProtection: async () => true,
    onOpenSource: jest.fn(),
    services: f.services,
  };
  const controller = createNavigationController<AppNavigationRoute>(
    'overview-daily-summary',
  );
  const view = (hasRoomAboveReport = true, profile = profileHeight) => (
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner="screen"
        surface={NavigationGlassFallbackSurface}
      >
        {actions => (
          <FloatingIdentityInset.Provider value={profile}>
            <OverviewConversationScroll
              ownsBottom
              canHostHeading={hasRoomAboveReport}
            >
              <OverviewRemovalRoute
                value={{ ownership: actions.ownership, back: jest.fn() }}
              >
                <OverviewDailyReportNativeBody {...props} />
              </OverviewRemovalRoute>
            </OverviewConversationScroll>
          </FloatingIdentityInset.Provider>
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>
  );
  const mounted = await render(view());
  try {
    await screen.findByTestId('saved-template-text-surface');
    await screen.findByTestId(realDeleteID);
    await nativeViewport();
    const region = screen.getByTestId('navigation-content-region');
    const expectPending = () => {
      const pending = within(
        screen.getByTestId('navigation-direct-pending-dock'),
      );
      const style = StyleSheet.flatten(region.props.style);
      expect(style.top).toBe(safe.top);
      expect(style.overflow).toBeUndefined();
      expect(pending.getByTestId(realDeleteID)).toBeVisible();
    };
    expectPending();
    expect(
      within(
        screen.getByTestId('navigation-route-floating-header'),
      ).getByTestId(headingID),
    ).toBeVisible();
    expect(
      screen.getAllByTestId('overview-profile-top-clearance'),
    ).toHaveLength(1);
    expect(screen.getByTestId('overview-profile-top-clearance')).toHaveStyle({
      height: profileHeight,
    });
    await measureTitle(140);
    expect(StyleSheet.flatten(region.props.style).top).toBe(safe.top);
    expect(StyleSheet.flatten(region.props.style).overflow).toBeUndefined();
    expect(
      within(screen.getByTestId('navigation-hosted-route-actions')).getByTestId(
        realDeleteID,
      ),
    ).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getAllByTestId(realDeleteID)).toHaveLength(1);
    expect(screen.getAllByTestId(headingID)).toHaveLength(1);
    expect(screen.getAllByTestId('saved-template-text-surface')).toHaveLength(
      1,
    );

    const expandedProfile = profileHeight + 38;
    measuredOrigin = expandedProfile;
    await mounted.rerender(view(true, expandedProfile));
    expect(screen.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    await measureTitle(140, profileHeight);
    expect(screen.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    await measureTitle(140, expandedProfile);
    expect(screen.getByTestId('navigation-hosted-route-actions')).toBeVisible();
    expect(screen.getByTestId('overview-profile-top-clearance')).toHaveStyle({
      height: expandedProfile,
    });

    await measureTitle(350, expandedProfile);
    expect(screen.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    expect(screen.getByTestId(realDeleteID)).toBeVisible();
    expectPending();
    await act(async () => mounted.rerender(view(false)));
    expect(screen.queryByTestId('navigation-route-floating-header')).toBeNull();
    expect(screen.getAllByTestId(headingID)).toHaveLength(1);
    expect(
      screen.getAllByTestId('overview-profile-top-clearance'),
    ).toHaveLength(1);
    expect(screen.getByTestId(realDeleteID)).toBeVisible();
    expect((await f.reportStorage.lookup(identity)).status).toBe('saved');
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
  } finally {
    await mounted.unmount();
    publication.retire();
    nativeScene.restore();
    database.mockRestore();
    f.close();
    AppState.currentState = oldPhase;
    await act(() => Dimensions.set({ window: oldWindow }));
    measure.mockRestore();
    time.mockRestore();
  }
});
