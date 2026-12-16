import '../../../test-support/mocks/safeArea';
import '../testSupport/activeSettingsSyncProtection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, AppState, StyleSheet, View } from 'react-native';
import { selectionStore } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { NavigationSurfaceProps } from '../../navigation/NavigationActionBar';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { createNavigationController } from '../../navigation/navigationController';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { resolveNavigationRootLayout } from '../../navigation/navigationRootLayout';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { AppRouteContent } from '../AppRouteContent';
import { appSpacing } from '../../layout/appSpacing';
import { settingsListSurface } from '../settingsListColors';
import { settingsSubsectionStyles } from '../SettingsSubsection';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';

jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(async () => {
    throw new Error('Synthetic settings fixture has no persistent consent');
  }),
}));

function ReactSurface({ children, testID, style }: NavigationSurfaceProps) {
  return (
    <View pointerEvents="box-none" style={style} testID={testID}>
      {children}
    </View>
  );
}

test.each(['privacy', 'stay-then-discard', 'save'] as const)(
  'the expanded React Settings route keeps Back and the sole commit on its measured rail: %s',
  async outcome => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const controller = createNavigationController<AppNavigationRoute>('root');
    const persisted = selectionStore(null);
    const committed = jest.fn();
    const option = createAppleSelectionOption('available');
    const settings = recordsRouteTestProps();
    const serviceDependencies = {
      selectedAi: {
        selectionStore: persisted,
        loadAppleOption: async () => option,
      },
    };
    const view = await render(
      <NavigationRouteAdapter
        controller={controller}
        contentLayoutOwner={appContentLayoutOwner}
        scrollable={route => appRouteIsScrollable(route, 'settings')}
        surface={ReactSurface}
      >
        {actions => (
          <AppRouteContent
            {...settings}
            activeTab="settings"
            actions={actions}
            openProviderSettings={() => controller.push('settings-provider')}
            serviceDependencies={serviceDependencies}
            onProviderSelectionCommitted={committed}
          />
        )}
      </NavigationRouteAdapter>,
    );
    try {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor'),
        'geometryChange',
        { nativeEvent: openGeometry },
      );
      const privacy = outcome === 'privacy';
      const route = privacy ? 'settings-privacy' : 'settings-provider';
      await fireEvent.press(
        screen.getByTestId(
          privacy
            ? 'settings-open-permissions-and-sync'
            : 'settings-open-provider',
        ),
      );
      await screen.findByTestId(
        privacy
          ? 'settings-permissions-and-sync-title'
          : 'settings-provider-screen',
      );
      expect(controller.getSnapshot().currentRoute.name).toBe(route);
      expect(screen.getByTestId('navigation-right-rail')).toBeVisible();
      const layout = resolveNavigationRootLayout(
        createNavigationGeometrySnapshot(openGeometry),
      );
      if (layout.placement !== 'right')
        throw new Error('The Open fixture must admit the right rail');
      const back = screen.getByTestId('navigation-back');
      expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
      expect(back).toBeEnabled();
      expect(StyleSheet.flatten(back.parent?.props.style)).toMatchObject({
        position: 'absolute',
        top: layout.railTopInset,
        right: layout.railRightInset,
      });

      if (privacy) {
        await screen.findByRole('header', { name: '최근 동기화' });
        for (const title of ['권한', '최근 동기화', '백업과 복구']) {
          expect(screen.getByRole('header', { name: title })).toHaveStyle(
            settingsSubsectionStyles.heading,
          );
        }
        for (const id of [
          'settings-privacy-permissions',
          'settings-recent-sync-card',
        ]) {
          expect(screen.getByTestId(id)).toHaveStyle({
            ...settingsListSurface,
            paddingHorizontal: appSpacing.lg,
          });
        }
        await fireEvent.press(back);
      } else {
        await openFeatureModelChoices('conversation', 'Apple');
        await chooseSystemOption(
          'conversation-feature-model-model',
          'Apple Intelligence',
        );
        const save = await screen.findByTestId('provider-selection-confirm');
        expect(save).toBeEnabled();
        expect(
          screen.getAllByTestId('provider-selection-confirm'),
        ).toHaveLength(1);
        const rail = screen.getByTestId('navigation-right-rail-host');
        const pageDock = within(rail).getByTestId(
          'navigation-page-action-surface',
        );
        expect(pageDock).toBeVisible();
        expect(pageDock).toContainElement(save);
        expect(
          within(pageDock).getByTestId('provider-selection-cancel'),
        ).toBeEnabled();
        expect(screen.getAllByTestId('provider-selection-cancel')).toHaveLength(
          1,
        );
        expect(screen.queryByTestId('feature-model-commit')).toBeNull();
        expect(
          within(rail).getByTestId('navigation-right-rail'),
        ).toContainElement(back);
        expect(
          within(screen.getByTestId('settings-provider-screen')).queryByTestId(
            'provider-selection-confirm',
          ),
        ).toBeNull();
        if (outcome === 'save') {
          await fireEvent.press(save);
          const allow = await screen.findByTestId('inference-disclosure-allow');
          expect(allow).toBeEnabled();
          expect(persisted.save).not.toHaveBeenCalled();
          await fireEvent.press(
            screen.getByTestId('inference-disclosure-cancel'),
          );
          expect(controller.getSnapshot().currentRoute.name).toBe(route);
          expect(persisted.save).not.toHaveBeenCalled();
          expect(committed).not.toHaveBeenCalled();
          return;
        }
        await fireEvent.press(back);
        await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
        const stay = alert.mock.calls
          .at(-1)?.[2]
          ?.find(button => button.style === 'cancel');
        await act(async () => stay?.onPress?.());
        expect(controller.getSnapshot().currentRoute.name).toBe(route);
        expect(persisted.save).not.toHaveBeenCalled();
        await fireEvent.press(back);
        await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
        const discard = alert.mock.calls
          .at(-1)?.[2]
          ?.find(button => button.style === 'destructive');
        await act(async () => discard?.onPress?.());
      }
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe('root'),
      );
      expect(persisted.save).not.toHaveBeenCalled();
      expect(committed).not.toHaveBeenCalled();
    } finally {
      AppState.currentState = phase;
      alert.mockRestore();
      await view.unmount();
    }
  },
);
