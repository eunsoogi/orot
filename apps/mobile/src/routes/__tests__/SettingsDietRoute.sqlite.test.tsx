import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, View } from 'react-native';
import { t } from '../../i18n';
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
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';
import type { AppNavigationRoute } from '../appNavigationRoute';

// Keep the actual Settings, Privacy and Diet consent owners mounted.
jest.mock('../AppOverviewRoute', () => ({}));
jest.mock('../RecordsMaterialDestination', () => ({}));
jest.mock('../RecordsRoute', () => ({}));
jest.mock('../ScheduleOwnedRoute', () => ({}));
jest.mock('../SettingsProviderRoute', () => ({
  SettingsProviderRoute() {
    const { useNavigationLeaveStateRegistration } =
      jest.requireActual<typeof import('../../navigation')>('../../navigation');
    // A page without a leave state cannot be left.
    useNavigationLeaveStateRegistration({
      canLeave: true,
      hasUnsavedChanges: false,
      isRecording: false,
      hasOngoingOperation: false,
      revision: 0,
      inputRevision: 0,
    });
    return null;
  },
}));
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
  'the diet page owns the registration preference and puts consent guidance in the existing info on %s',
  async layout => {
    const fixture = await lookupFixture();
    const controller = createNavigationController<AppNavigationRoute>('root');
    const session = createDietSession('2035-01-01');
    const fake = fakeDietMenuAnalysis({ gate: passedGate('consent_required') });
    const ports = {
      ...fake,
      automatic: async () => (await fixture.setting.read()).state !== 'off',
      setAutomatic: (on: boolean) => fixture.setting.write(on),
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
                openProviderSettings={() =>
                  controller.push('settings-provider')
                }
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
      expect(screen.getByTestId(toggle)).toHaveProp('value', true);
      expect(screen.queryByTestId('settings-diet-menu-auto-status')).toBeNull();
      expect(
        screen.queryByRole('button', { name: '모델 설정 열기' }),
      ).toBeNull();
      expect(
        screen.getByTestId('settings-diet-record-sharing-info'),
      ).toBeVisible();
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        await fireEvent.press(
          screen.getByTestId('settings-diet-menu-auto-info'),
        );
        expect(alert).toHaveBeenCalledWith(
          t('settings.dietMenuAuto.title'),
          [
            t('settings.dietMenuAuto.info'),
            t('settings.dietMenuAuto.onWithoutConsent'),
          ].join('\n\n'),
        );
      } finally {
        alert.mockRestore();
      }
      expect(controller.getSnapshot().currentRoute.name).toBe('settings-diet');
      expect(await fixture.setting.read()).toEqual({ state: 'unset' });
      await back();
      await fireEvent.press(
        await screen.findByTestId('settings-open-provider'),
      );
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'settings-provider',
        ),
      );
      await back();
      const row = await screen.findByTestId(privacy);
      expect(row).toHaveProp('accessibilityLabel', '개인정보 처리방침');
      await fireEvent.press(row);
      await screen.findByTestId('unified-consent-management');
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'settings-privacy-policy',
      );
      expect(
        screen.getByTestId('settings-privacy-policy-document'),
      ).toBeVisible();
      expect(
        screen.getByTestId('settings-privacy-external-transfer'),
      ).toBeVisible();
      expect(screen.queryByTestId(toggle)).toBeNull();
      expect(
        screen.queryByTestId('settings-diet-record-sharing-toggle'),
      ).toBeNull();
      await back();
      fake.check.mockResolvedValue(passedGate('ready'));
      await fireEvent.press(await screen.findByTestId(root));
      expect(await screen.findByTestId(toggle)).toHaveProp('value', true);
      await waitFor(() =>
        expect(
          screen.queryByTestId('settings-diet-menu-auto-status'),
        ).toBeNull(),
      );
      expect(screen.getByTestId('settings-diet-menu-auto-info')).toBeVisible();
      expect(
        screen.queryByText(/Synthetic provider|Synthetic model/),
      ).toBeNull();
      await fireEvent(screen.getByTestId(toggle), 'valueChange', false);
      await waitFor(async () =>
        expect(await fixture.setting.read()).toEqual({ state: 'off' }),
      );
      await back();
      await fireEvent.press(await screen.findByTestId(root));
      expect(await screen.findByTestId(toggle)).toHaveProp('value', false);
      expect(screen.queryByTestId('settings-diet-menu-auto-status')).toBeNull();
      expect(fake.run).not.toHaveBeenCalled();
    } finally {
      await tree.unmount();
      fixture.close();
    }
  },
);
