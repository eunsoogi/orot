import '../../../test-support/mocks/bottomSafeArea';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { Alert, Dimensions, StyleSheet, Text } from 'react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { SettingsPermissionList } from '../SettingsPermissionList';
import { SettingsPrivacyPolicyRoute } from '../SettingsPrivacyPolicyRoute';

jest.mock('../../storage/storedTransferConsent', () => ({
  transferConsentStored: async () => false,
  subscribeTransferConsents: () => () => {},
}));
jest.mock('../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
}));

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const measuredBounds = new Map<
  string,
  { readonly x: number; readonly width: number }
>();

const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };

function viewport(width: number, fontScale = 1) {
  return { ...originalWindow, width, height: 800, scale: 1, fontScale };
}

function geometry(width: number, divided: boolean): NavigationGeometryPayload {
  return {
    windowBounds: { x: 0, y: 0, width, height: 800 },
    safeAreaInsets: noInsets,
    reservedRegionsSupported: divided,
    reservedRegions: divided
      ? [
          {
            id: 'privacy-division',
            kind: 'division',
            frame: { x: 760, y: 0, width: 16, height: 800 },
            margins: noInsets,
            isActive: true,
          },
          {
            id: 'privacy-right-rail',
            kind: 'occlusion',
            frame: { x: width - 60, y: 0, width: 60, height: 800 },
            margins: noInsets,
            isActive: true,
          },
        ]
      : [],
  };
}

function columnsAxis() {
  return StyleSheet.flatten(
    screen.getByTestId('settings-privacy-columns').props.style,
  )?.flexDirection;
}

beforeEach(() => {
  measuredBounds.clear();
  Dimensions.set({ window: viewport(1600), screen: viewport(1600) });
  mockMeasureInWindow(function (
    this: { readonly props: { readonly testID?: string } },
    callback,
  ) {
    const bounds = measuredBounds.get(this.props.testID ?? '');
    if (bounds) callback(bounds.x, 0, bounds.width, 800);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  Dimensions.set({ window: originalWindow, screen: originalScreen });
});

test('uses native privacy regions, stays one column, and preserves both notices through reflow', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const reset = jest.mocked(resetInferenceConsentReceipts);
  measuredBounds.set('settings-privacy-columns-host', { x: 24, width: 1500 });

  await render(
    <NavigationRouteAdapter
      contentLayoutOwner={appContentLayoutOwner}
      controller={controller}
    >
      {actions =>
        actions.route.name === 'settings-privacy-policy' ? (
          <SettingsPrivacyPolicyRoute />
        ) : (
          <Text testID="home-route">Home</Text>
        )
      }
    </NavigationRouteAdapter>,
  );
  await act(async () => {
    controller.push('settings-privacy-policy');
  });

  expect(typeof appContentLayoutOwner).toBe('function');
  if (typeof appContentLayoutOwner === 'function') {
    expect(appContentLayoutOwner(controller.getSnapshot().currentRoute)).toBe(
      'screen',
    );
  }
  expect(
    screen.queryByTestId(
      `navigation-route-columns-${controller.getSnapshot().currentRoute.key}`,
    ),
  ).toBeNull();
  for (const id of [
    'settings-privacy-policy-document',
    'settings-privacy-external-transfer',
  ]) {
    expect(
      StyleSheet.flatten(screen.getByTestId(id).props.style),
    ).toMatchObject({
      backgroundColor: appColors.surface,
    });
  }
  expect(columnsAxis()).toBe('column');
  expect(screen.queryByTestId('inference-consent-clear')).toBeNull();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(2);
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  expect(screen.queryByTestId('privacy-open-system-settings')).toBeNull();

  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    { nativeEvent: geometry(1600, true) },
  );
  expect(columnsAxis()).toBe('column');
  expect(screen.queryByTestId('settings-privacy-columns-secondary')).toBeNull();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('settings-privacy-columns-primary').props.style,
    )?.width,
  ).toBeGreaterThan(320);

  measuredBounds.set('settings-privacy-columns-host', { x: 24, width: 552 });
  await act(async () => {
    Dimensions.set({ window: viewport(600, 2), screen: viewport(600, 2) });
  });
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    { nativeEvent: geometry(600, false) },
  );
  expect(columnsAxis()).toBe('column');
  expect(screen.getByTestId('settings-privacy-policy-document')).toBeTruthy();
  expect(screen.getByTestId('settings-privacy-external-transfer')).toBeTruthy();
  expect(reset).not.toHaveBeenCalled();

  await act(async () => {
    expect(await controller.requestBack()).toBe(true);
  });
  expect(controller.getSnapshot().currentRoute.name).toBe('root');
});

test('privacy explanations do not change iOS permissions or stored consent', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const reset = jest.mocked(resetInferenceConsentReceipts);
  reset.mockClear();
  await render(<SettingsPermissionList />);
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  expect(screen.queryByText(t('settings.permission.microphone'))).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', {
      name: t('settings.informationFor', {
        title: t('settings.permission.microphoneTitle'),
      }),
    }),
  );
  expect(alert).toHaveBeenCalledWith(
    t('settings.permission.microphoneTitle'),
    t('settings.permission.microphone'),
  );
  expect(reset).not.toHaveBeenCalled();
});
