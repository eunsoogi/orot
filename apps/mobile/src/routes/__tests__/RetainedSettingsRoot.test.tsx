import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { AppRootTab } from '../../navigation/rootTabs';
import { createNavigationController } from '../../navigation/navigationController';
import { AppRetainedConversationTab } from '../AppRetainedConversationTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { SettingsRouteRow } from '../SettingsRouteRows';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));

test('Settings retains one scroll view and retires its actions synchronously', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const intent = { tab: 'settings' as AppRootTab };
  const opened = jest.fn();
  const actions = {
    route: controller.getSnapshot().currentRoute,
    onBack: async () => false,
    onHome: async () => false,
    push: () => null,
    replace: () => null,
    registerLeaveState: () => () => {},
  };
  const tabs = (activeTab: AppRootTab) => (
    <AppRetainedConversationTab
      actions={actions}
      activeTab={activeTab}
      conversationOnOverview
      isRootSettingsCurrent={() => intent.tab === 'settings'}
      renderConversation={(_actions, child) => child}
    >
      {activeTab === 'settings' ? (
        <SettingsRouteRow
          title="Test Settings action"
          symbol="sparkles"
          testID="settings-test-action"
          onPress={opened}
        />
      ) : (
        <Text>{activeTab}</Text>
      )}
    </AppRetainedConversationTab>
  );
  const view = await render(tabs('settings'));
  const scroll = screen.getByTestId('navigation-route-scroll');
  const action = screen.getByTestId('settings-test-action');
  const before = action.props.onPress;
  // Root selection changes before React updates hidden/pointer props.
  intent.tab = 'records';
  await act(async () => before());
  expect(opened).not.toHaveBeenCalled();

  await view.rerender(tabs('records'));
  expect(screen.queryByTestId('settings-test-action')).toBeNull();
  expect(screen.getByText('records')).toBeVisible();
  expect(
    screen.getByTestId('navigation-route-scroll', {
      includeHiddenElements: true,
    }),
  ).toBe(scroll);
  await fireEvent.press(
    screen.getByTestId('settings-test-action', { includeHiddenElements: true }),
  );
  expect(opened).not.toHaveBeenCalled();

  intent.tab = 'settings';
  await view.rerender(tabs('settings'));
  expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
  await fireEvent.press(screen.getByTestId('settings-test-action'));
  expect(opened).toHaveBeenCalledTimes(1);
});
