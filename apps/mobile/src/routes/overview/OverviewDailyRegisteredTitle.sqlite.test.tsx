import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { AppState, Dimensions, StyleSheet } from 'react-native';
import { MeasuredInsetsFixture } from '../../../test-support/measuredLayoutFixture';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { FloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { createNavigationController } from '../../navigation/navigationController';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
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

jest.mock('../../storage/officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));

const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const profileHeight = 88;
const realDeleteID = 'generated-material-detail-delete';
const headingID = 'overview-analysis-daily-summary-title';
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

const headingStyle = () =>
  StyleSheet.flatten(screen.getByTestId(headingID).props.style);

test('the saved Daily body keeps its title in the scrolled report and its Delete on the shared line', async () => {
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  const oldWindow = Dimensions.get('window');
  Dimensions.set({ window: { ...oldWindow, ...frame, fontScale: 1 } });
  const time = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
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
  const view = (profile = profileHeight) => (
    <MeasuredInsetsFixture value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner="screen"
        surface={NavigationGlassFallbackSurface}
      >
        {actions => (
          <FloatingIdentityInset.Provider value={profile}>
            <OverviewConversationScroll ownsBottom>
              <OverviewRemovalRoute
                value={{ ownership: actions.ownership, back: jest.fn() }}
              >
                <OverviewDailyReportNativeBody {...props} />
              </OverviewRemovalRoute>
            </OverviewConversationScroll>
          </FloatingIdentityInset.Provider>
        )}
      </NavigationRouteAdapter>
    </MeasuredInsetsFixture>
  );
  const mounted = await render(view());
  try {
    await screen.findByTestId('saved-template-text-surface');
    await screen.findByTestId(realDeleteID);
    await nativeViewport();
    const scroll = screen.getByTestId('overview-profile-top-clearance').parent!;
    const expectShared = (profile: number) => {
      expect(screen.getAllByTestId(headingID)).toHaveLength(1);
      expect(within(scroll).getByTestId(headingID)).toBeVisible();
      expect(within(scroll).queryByTestId(realDeleteID)).toBeNull();
      expect(shellTopFrames(frame.width)).toEqual({
        [realDeleteID]: [326, 82, 44, 44],
      });
      expectNoBand(safe.top);
      expect(headingStyle()).toMatchObject({ paddingEnd: 52 });
      expect(screen.getByTestId('overview-profile-top-clearance')).toHaveStyle({
        height: profile,
      });
      expect(screen.getAllByTestId('saved-template-text-surface')).toHaveLength(
        1,
      );
    };
    expectShared(profileHeight);
    await mounted.rerender(view(profileHeight + 38));
    expectShared(profileHeight + 38);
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
    time.mockRestore();
  }
});
