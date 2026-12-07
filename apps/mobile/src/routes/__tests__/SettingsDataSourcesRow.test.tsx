import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { SettingsRoute } from '../SettingsRoute';
import { settingsRouteResolverOptions } from '../settingsRouteTestSupport';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

test('Settings lists data sources as its last destination', async () => {
  const onOpenDataSources = jest.fn();
  await render(
    <SettingsRoute
      selectedProvider="Cached provider label"
      selectedAiResolverOptions={settingsRouteResolverOptions()}
      onOpenProviderSettings={jest.fn()}
      onOpenAccounts={jest.fn()}
      onOpenPrivacy={jest.fn()}
      onOpenMemory={jest.fn()}
      onOpenDisplayMode={jest.fn()}
      onOpenNotifications={jest.fn()}
      onOpenPrivacyPolicy={jest.fn()}
      onOpenHealthData={jest.fn()}
      onOpenSyncStatus={jest.fn()}
      onOpenDataSources={onOpenDataSources}
    />,
  );

  const rows = within(screen.getByTestId('settings-destinations')).getAllByRole(
    'button',
  );
  expect(rows.slice(-2).map(row => row.props.accessibilityLabel)).toEqual([
    '개인정보 처리 방침',
    '데이터 출처',
  ]);
  fireEvent.press(screen.getByTestId('settings-open-data-sources'));
  expect(onOpenDataSources).toHaveBeenCalledTimes(1);
});
