import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { useEffect } from 'react';
import type { AppRootTab } from '../../navigation/rootTabs';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import { createNavigationController } from '../../navigation/navigationController';
import { AppRetainedConversationTab } from '../AppRetainedConversationTab';
import { useRootTabPresentation } from '../RetainedRootTabPresentation';
import type { AppNavigationRoute } from '../appNavigationRoute';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));

test('retained Records mounts once and revokes hidden actions', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  let owns = false;
  let action: () => void = () => {};
  const mounted = jest.fn();
  const push = jest.fn(() => null);
  const actions: NavigationRouteActions<AppNavigationRoute> = {
    route: controller.getSnapshot().currentRoute,
    onBack: async () => false,
    onHome: async () => false,
    push,
    replace: () => null,
    registerLeaveState: () => () => {},
  };
  function Records() {
    const scene = useRootTabPresentation(actions);
    useEffect(() => {
      mounted();
    }, []);
    action = () => {
      scene.actions.push('saved-recordings');
    };
    return <Text>{scene.visible ? 'Records visible' : 'Records hidden'}</Text>;
  }
  const renderTab = (activeTab: AppRootTab) => (
    <AppRetainedConversationTab
      actions={actions}
      activeTab={activeTab}
      conversationOnOverview
      isRootRecordsCurrent={() => owns}
      renderConversation={(_actions, body) => body}
    >
      {activeTab === 'records' ? <Records /> : <Text>{activeTab}</Text>}
    </AppRetainedConversationTab>
  );
  const view = await render(renderTab('overview'));
  expect(mounted).not.toHaveBeenCalled();
  owns = true;
  await view.rerender(renderTab('records'));
  expect(screen.getByText('Records visible')).toBeVisible();
  expect(mounted).toHaveBeenCalledTimes(1);
  const staleCall = action;
  owns = false;
  await act(async () => staleCall());
  expect(push).not.toHaveBeenCalled();
  await view.rerender(renderTab('settings'));
  expect(screen.getByText('settings')).toBeVisible();
  expect(screen.queryByText('Records hidden')).toBeNull();
  expect(
    screen.queryByText('Records hidden', { includeHiddenElements: true }),
  ).not.toBeNull();
  await act(async () => action());
  expect(push).not.toHaveBeenCalled();
  await view.rerender(renderTab('records'));
  expect(screen.getByText('Records visible')).toBeVisible();
  expect(mounted).toHaveBeenCalledTimes(1);
  await act(async () => action());
  expect(push).not.toHaveBeenCalled();
  owns = true;
  await act(async () => action());
  expect(push).toHaveBeenCalledTimes(1);
});
