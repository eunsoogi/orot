import '../testSupport/activeSettingsSyncProtection';
import { scrollEdgePage } from '../testSupport/scrollEdgePage';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Linking, StyleSheet } from 'react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import { SettingsBackupRoute } from '../SettingsBackupRoute';
import { SettingsPermissionList } from '../SettingsPermissionList';
import { SettingsPrivacyPolicyRoute } from '../SettingsPrivacyPolicyRoute';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

jest.mock('../../backup/useICloudBackup', () => ({
  iCloudBackupController: () => ({}),
  // A full iCloud offers only the iOS Settings action besides a retry.
  useICloudBackupSnapshot: () => ({
    status: {
      ...jest.requireActual('../../backup/iCloudBackupStatus')
        .initialICloudBackupStatus,
      introAcknowledged: true,
      lastErrorCode: 'quotaExceeded',
    },
    unavailableInBuild: false,
    running: false,
    pending: false,
  }),
}));

const { bottom, page } = scrollEdgePage();

function expectRightEdge(id: string, gutter: number) {
  const scroll = screen.getByTestId(id);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBe(-84);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingRight: 84 + gutter,
    paddingBottom: 56,
  });
  expect(scroll.props.scrollIndicatorInsets).toMatchObject({
    right: 0,
    bottom: 40,
  });
  expect(scroll.props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
}

afterEach(() => jest.restoreAllMocks());

test('backup and privacy keep OS Settings as a user action inside the existing page', async () => {
  const settings = jest
    .spyOn(Linking, 'openSettings')
    .mockImplementation(async () => {});
  const backup = await render(page(<SettingsBackupRoute />));
  expectRightEdge('settings-backup-scroll', 0);
  expect(settings).not.toHaveBeenCalled();
  await fireEvent.press(
    within(screen.getByTestId('settings-backup-scroll')).getByTestId(
      'backup-action-openSettings',
    ),
  );
  expect(settings).toHaveBeenCalledTimes(1);
  await backup.unmount();

  const privacy = await render(page(<SettingsPrivacyPolicyRoute />));
  const scroll = screen.getByTestId('settings-privacy-scroll');
  expectRightEdge('settings-privacy-scroll', 20);
  expect(settings).toHaveBeenCalledTimes(1);
  await privacy.rerender(page(<SettingsPrivacyPolicyRoute />, bottom));
  expect(screen.getByTestId('settings-privacy-scroll')).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBeUndefined();
  await privacy.unmount();

  await render(page(<SettingsPermissionList />));
  await fireEvent.press(screen.getByTestId('privacy-open-system-settings'));
  expect(settings).toHaveBeenCalledTimes(2);
});

test('Sync Status retains its explicit retry and one loaded scroll page at the new edge', async () => {
  const retrySync = jest.fn(async () => ({
    status: 'complete' as const,
    attemptedFeatures: ['sleep'] as const,
  }));
  await render(
    page(
      <SettingsSyncStatusRoute
        loadSelection={async () => ['sleep']}
        loadStatus={async () => null}
        retrySync={retrySync}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: async () => 'fullAccess',
          refresh: async () => undefined,
        }}
      />,
    ),
  );
  await screen.findByTestId('settings-sync-status-scroll');
  expectRightEdge('settings-sync-status-scroll', 0);
  // The same gutter is applied inside the measured region, not outside it.
  expect(screen.getByTestId('settings-sync-status-page')).toHaveStyle({
    paddingHorizontal: 20,
  });
  expect(retrySync).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByTestId('settings-sync-retry'));
  expect(retrySync).toHaveBeenCalledTimes(1);
});

test.each([
  ['settings-provider', 'settings-provider-screen', 'actual-route', true],
  ['settings-accounts', 'settings-accounts-screen', 'actual-route', true],
  ['settings-provider', 'settings-provider-screen', undefined, false],
  ['feature', 'provider-selection-screen', 'feature-overlay', false],
] as const)(
  '%s only borrows the outer rail when it is a measured Settings route (%s, %s)',
  async (presentation, id, navigationRouteKey, ownsEdge) => {
    const load = jest.fn(async () => null);
    const save = jest.fn(async () => {});
    await render(
      page(
        <ProviderSelectionScreen
          navigationRouteKey={navigationRouteKey}
          options={[]}
          presentation={presentation}
          requirements={{ inputTypes: ['text'] }}
          selectionStore={{ load, save, clear: async () => {} }}
        />,
      ),
    );
    const scroll = screen.getByTestId(id);
    const measure = async (width: number) => {
      const lane = screen.queryByTestId('provider-selection-scroll-lane');
      if (lane) {
        await fireEvent(lane, 'layout', {
          nativeEvent: { layout: { x: 0, y: 0, width, height: 640 } },
        });
      }
    };

    expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBeUndefined();
    await measure(240);
    expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBeUndefined();
    await measure(382);
    if (ownsEdge) expectRightEdge(id, 20);
    else {
      expect(
        StyleSheet.flatten(scroll.props.style)?.marginRight,
      ).toBeUndefined();
      expect(
        scroll.props.automaticallyAdjustsScrollIndicatorInsets,
      ).toBeUndefined();
    }
    expect(screen.getByTestId(id)).toBe(scroll);
    expect(load).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  },
);
