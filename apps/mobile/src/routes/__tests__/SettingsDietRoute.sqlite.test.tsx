import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { AppRouteContent } from '../AppRouteContent';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import type { NavigationSurfaceProps } from '../../navigation/NavigationActionBar';
import { createNavigationController } from '../../navigation/navigationController';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import { createDietSession, DietSessionContext } from '../../diet/dietSession';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../../diet/testSupport/dietMenuAnalysisSupport';
import { lookupFixture } from '../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  agreeToMealMenuAutoAnalysis,
  declineMealMenuAutoAnalysis,
} from '../../diet/mealMenuAutoAnalysisSetting';
import { recognitionTarget } from '../../diet/mealMenuRecognitionGate';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';
import type { AppNavigationRoute } from '../appNavigationRoute';

// Keep the actual Settings, Privacy and Diet consent owners mounted.
jest.mock('../AppOverviewRoute', () => ({}));
jest.mock('../RecordsMaterialDestination', () => ({}));
jest.mock('../RecordsRoute', () => ({}));
jest.mock('../ScheduleOwnedRoute', () => ({}));
jest.mock('../SettingsProviderRoute', () => ({}));
jest.mock('../../diet/DietHomeRoute', () => ({}));
jest.mock('../../diet/MealDetailRoute', () => ({}));
jest.mock('../../diet/MealReviewRoute', () => ({}));
jest.mock('../../recording/RecordingScreen', () => ({}));

jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(async () => {
    throw new Error(
      'Synthetic settings fixture has no persistent inference consent',
    );
  }),
}));

function Surface({ children, testID, style }: NavigationSurfaceProps) {
  return (
    <View pointerEvents="box-none" style={style} testID={testID}>
      {children}
    </View>
  );
}
const toggle = 'settings-diet-menu-auto-toggle';
const title = 'settings-diet-title';

test.each(['compact', 'measured Duo'] as const)(
  'Settings moves the existing diet preference and consent return into its own page on %s',
  async layout => {
    const fixture = await lookupFixture();
    const controller = createNavigationController<AppNavigationRoute>('root');
    const session = createDietSession('2035-01-01');
    const pending = passedGate('consent_required');
    const fake = fakeDietMenuAnalysis({ gate: pending });
    const ports = {
      ...fake,
      automatic: async () => (await fixture.setting.read()).state === 'on',
      decline: async () => declineMealMenuAutoAnalysis(fixture.setting),
    };
    const settings = recordsRouteTestProps();
    const tree = await render(
      <DietSessionContext.Provider value={session}>
        <DietMenuAnalysisContext.Provider value={() => ports}>
          <NavigationRouteAdapter
            controller={controller}
            compactChrome
            contentLayoutOwner={appContentLayoutOwner}
            scrollable={route => appRouteIsScrollable(route, 'settings')}
            surface={Surface}
          >
            {actions => (
              <AppRouteContent
                {...settings}
                activeTab="settings"
                actions={actions}
              />
            )}
          </NavigationRouteAdapter>
        </DietMenuAnalysisContext.Provider>
      </DietSessionContext.Provider>,
    );
    const hasDuo = layout === 'measured Duo';
    try {
      if (hasDuo)
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor'),
          'geometryChange',
          { nativeEvent: openGeometry },
        );
      const root = 'settings-open-diet';
      const privacy = 'settings-open-privacy-policy';
      const back = async () => {
        if (hasDuo) {
          const rail = within(screen.getByTestId('navigation-right-rail'));
          await fireEvent.press(rail.getByTestId('navigation-back'));
        } else {
          const scene = screen.getByTestId(
            `navigation-route-scene-${controller.getSnapshot().currentRoute.key}`,
          );
          await fireEvent(scene, 'accessibilityEscape');
        }
      };
      const ids = within(screen.getByTestId('settings-assistant-group'))
        .getAllByRole('button')
        .map(button => button.props.testID as string);
      expect(ids[ids.indexOf('settings-open-provider') + 1]).toBe(root);
      await fireEvent.press(screen.getByTestId(root));
      await screen.findByTestId(title);
      expect(screen.getAllByTestId(toggle)).toHaveLength(1);
      expect(
        screen.getAllByTestId('settings-diet-record-sharing-row'),
      ).toHaveLength(1);
      expect(
        screen.queryByTestId('settings-diet-record-sharing-toggle'),
      ).toBeNull();
      const mealRecords = screen.getByTestId(
        'settings-diet-record-sharing-unavailable-toggle',
      );
      expect(mealRecords).toBeDisabled();
      await fireEvent.press(mealRecords);
      expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
      expect(screen.queryByTestId('settings-diet-menu-auto-status')).toBeNull();
      expect(await fixture.setting.read()).toEqual({ state: 'unasked' });
      await fireEvent(screen.getByTestId(toggle), 'valueChange', true);
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'diet-menu-analysis',
        ),
      );
      expect(fake.agree).not.toHaveBeenCalled();
      expect(await fixture.setting.read()).toEqual({ state: 'unasked' });
      await back();
      await screen.findByTestId(title);
      await back();
      await fireEvent.press(await screen.findByTestId(privacy));
      expect(
        await screen.findByTestId('settings-privacy-policy-summary'),
      ).toBeVisible();
      expect(
        screen.getByTestId('settings-privacy-external-transfer'),
      ).toBeVisible();
      expect(screen.queryByTestId(toggle)).toBeNull();
      expect(
        screen.queryByTestId('settings-diet-record-sharing-toggle'),
      ).toBeNull();
      await back();
      if (!('input' in pending))
        throw new Error('Synthetic photo input is required');
      expect(
        await agreeToMealMenuAutoAnalysis({
          store: fixture.setting,
          consent: fixture.consent,
          target: recognitionTarget(pending.input),
        }),
      ).toBe(true);
      fake.check.mockResolvedValue(passedGate('ready'));
      await fireEvent.press(await screen.findByTestId(root));
      expect(await screen.findByTestId(toggle)).toHaveProp('value', true);
      await fireEvent(screen.getByTestId(toggle), 'valueChange', false);
      await waitFor(async () =>
        expect(await fixture.setting.read()).toEqual({ state: 'off' }),
      );
      await back();
      await fireEvent.press(await screen.findByTestId(root));
      expect(await screen.findByTestId(toggle)).toHaveProp('value', false);
      expect(fake.run).not.toHaveBeenCalled();
    } finally {
      await tree.unmount();
      fixture.close();
    }
  },
);
