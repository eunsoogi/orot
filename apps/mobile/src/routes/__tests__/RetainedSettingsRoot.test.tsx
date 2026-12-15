import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import type { AppRootTab } from '../../navigation/rootTabs';
import { createNavigationController } from '../../navigation/navigationController';
import {
  AppRetainedConversationTab,
  rootTabPresentationGuards,
} from '../AppRetainedConversationTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { SettingsRouteRow } from '../SettingsRouteRows';

const transitions = installDisplayTransitions();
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
  await fireEvent.scroll(scroll, {
    nativeEvent: { contentOffset: { x: 0, y: 89 } },
  });
  await transitions(() => {
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(screen.getByTestId('settings-test-action')).toBe(action);
    expect(action).toBeVisible();
    expect(action).toBeEnabled();
    expect(opened).not.toHaveBeenCalled();
  });
  // Root selection changes before React updates hidden/pointer props.
  intent.tab = 'records';
  await fireEvent.press(action);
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

test('current Settings and Records navigation accepts startup phase, not cover or stale intent', () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const root = controller.getSnapshot().currentRoute;
  const selected = { current: 'settings' as AppRootTab };
  const guards = rootTabPresentationGuards(controller, root, selected, true);
  const initial = AppState.currentState;
  AppState.currentState = 'unknown';
  try {
    expect(guards.isRootSettingsCurrent()).toBe(true);
    expect(guards.isRootRecordsCurrent?.()).toBe(false);
    selected.current = 'records';
    expect(guards.isRootSettingsCurrent()).toBe(false);
    expect(guards.isRootRecordsCurrent?.()).toBe(true);
    AppState.currentState = 'inactive';
    expect(guards.isRootRecordsCurrent?.()).toBe(false);
    AppState.currentState = 'background';
    expect(guards.isRootRecordsCurrent?.()).toBe(false);
    AppState.currentState = 'active';
    expect(guards.isRootRecordsCurrent?.()).toBe(true);
    controller.push('schedule');
    expect(guards.isRootRecordsCurrent?.()).toBe(false);
  } finally {
    AppState.currentState = initial;
  }
});

test('new Diet root intent requires positively active in its exact route', () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const root = controller.getSnapshot().currentRoute;
  const selected = { current: 'diet' as AppRootTab };
  const { isRootDietCurrent } = rootTabPresentationGuards(
    controller,
    root,
    selected,
    true,
  );
  const prior = AppState.currentState;
  try {
    for (const phase of ['unknown', 'inactive', 'background'] as const) {
      AppState.currentState = phase;
      expect(isRootDietCurrent()).toBe(false);
    }
    AppState.currentState = 'active';
    expect(isRootDietCurrent()).toBe(true);
    selected.current = 'settings';
    expect(isRootDietCurrent()).toBe(false);
    selected.current = 'diet';
    controller.push('schedule');
    expect(isRootDietCurrent()).toBe(false);
  } finally {
    AppState.currentState = prior;
  }
});
