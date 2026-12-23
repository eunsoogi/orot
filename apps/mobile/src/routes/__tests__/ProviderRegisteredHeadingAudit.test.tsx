import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/bottomSafeArea';
import { Dimensions } from 'react-native';
import { attached } from '../../navigation/testSupport/physicalRailHarness';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { t } from '../../i18n';

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { loadPrivateCloudComputeOption } from '../../providers/selection/privateCloudCompute';
import { SettingsProviderRoute } from '../SettingsProviderRoute';
import { createSettingsDietModelFixture } from '../testSupport/settingsDietModelFixture';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../providers/selection/privateCloudCompute', () => ({
  ...jest.requireActual('../../providers/selection/privateCloudCompute'),
  loadPrivateCloudComputeOption: jest.fn(),
}));

const { legacy, next, selectionOf, store, serviceDependencies } =
  createSettingsDietModelFixture();

function Fixture() {
  return (
    <NavigationRouteAdapter
      controller={createNavigationController('settings-provider')}
      compactChrome
      contentLayoutOwner={appContentLayoutOwner}
      scrollable={route => appRouteIsScrollable(route, 'settings')}
    >
      {actions => (
        <SettingsProviderRoute
          actions={actions as never}
          onSelectionCommitted={jest.fn()}
          serviceDependencies={serviceDependencies as never}
        />
      )}
    </NavigationRouteAdapter>
  );
}

test('stock feature models uses its actual natural title to float the existing pending Save', async () => {
  const originalWindow = Dimensions.get('window'),
    originalScreen = Dimensions.get('screen');
  const viewport = { ...originalWindow, width: 390, height: 760, fontScale: 1 };
  Dimensions.set({ window: viewport, screen: viewport });
  mockMeasureInWindow();
  let mounted: Awaited<ReturnType<typeof render>> | undefined;
  try {
    jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue(next);
    await calendarModelStore.save(selectionOf(legacy));
    mounted = await render(<Fixture />);
    await reportOrdinaryPhoneGeometry();
    await waitFor(() =>
      expect(screen.getByTestId('diet-feature-model-model')).toHaveProp(
        'accessibilityValue',
        { text: 'Apple Intelligence' },
      ),
    );
    const scroll = screen.getByTestId('settings-provider-screen');
    expect(within(scroll).getByText(t('settings.featureModels'))).toBeVisible();
    expect(
      screen.queryByTestId('navigation-registered-heading-band'),
    ).toBeNull();
    await chooseSystemOption('diet-feature-model-model', '새 식단 모델');
    const selection = screen.getByTestId('diet-feature-model-model');
    const pendingValue = selection.props.accessibilityValue;
    expect(screen.getByText(t('settings.featureModels'))).toBeVisible();
    expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    await reportRegisteredActionHeading(390, 760, 120);
    expect(screen.getByTestId('navigation-hosted-route-actions')).toBeVisible();
    expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
    expect(screen.getByTestId('settings-provider-screen')).toBe(scroll);
    expect(screen.getByTestId('diet-feature-model-model')).toBe(selection);
    await reportRegisteredActionHeading(390, 760, 348);
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const dock = screen.getByTestId('navigation-direct-pending-dock');
    expect(within(dock).getByTestId('provider-selection-confirm')).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
    expect(screen.getByTestId('diet-feature-model-model')).toHaveProp(
      'accessibilityValue',
      pendingValue,
    );
    await reportRegisteredActionHeading(390, 760, 120);
    expect(screen.getByTestId('navigation-hosted-route-actions')).toBeVisible();
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent: attached('right', openGeometry) },
    );
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const rail = screen.getByTestId('navigation-page-action-surface');
    expect(rail).toHaveProp('layoutMode', 'right');
    expect(
      within(rail).getByTestId('provider-selection-confirm'),
    ).toBeVisible();
    expect(screen.getByTestId('settings-provider-screen')).toBe(scroll);
    expect(screen.getByTestId('diet-feature-model-model')).toBe(selection);
    expect(screen.getByTestId('diet-feature-model-model')).toHaveProp(
      'accessibilityValue',
      pendingValue,
    );
    expect(within(scroll).getByText(t('settings.featureModels'))).toBeVisible();
    expect(await dietClassificationModelStore.loadStrict()).toBeNull();
    expect(store.save).not.toHaveBeenCalled();
  } finally {
    await mounted?.unmount();
    Dimensions.set({ window: originalWindow, screen: originalScreen });
    jest.restoreAllMocks();
  }
});
