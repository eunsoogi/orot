import { act, renderHook } from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { useAppRootTab } from '../useAppRootTab';
import { createNavigationController } from '../../navigation/navigationController';
import { usePhotoRootNavigation } from '../../ragConversation/conversationPhotoRouteGeneration';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

test('a root tab switch retires the native photo epoch before exposing the new app tab', async () => {
  const original = NativeModules.ConversationExecutionModule;
  const mounted = await renderHook(useAppRootTab);
  const phases: string[] = [];
  NativeModules.ConversationExecutionModule = {
    ...original,
    retirePhotoRouteGeneration: jest.fn(() => {
      phases.push(mounted.result.current.activeTabRef.current);
      return true;
    }),
  };
  const observed: boolean[] = [];
  const stop = mounted.result.current.subscribeRootConversationVisibility(
    visible => observed.push(visible),
  );
  try {
    await act(() => {
      mounted.result.current.selectActiveTab('records');
      mounted.result.current.selectActiveTab('conversation');
    });
    expect(phases).toEqual(['overview', 'records']);
    expect(observed).toEqual([true, false, true]);
  } finally {
    stop();
    NativeModules.ConversationExecutionModule = original;
  }
});

test('only a root-owned store can retire the native mount on a session reset', () => {
  const local = createConversationSessions();
  const retire = jest.fn();
  const root = createConversationSessions({ retireNativePhotoRoute: retire });
  const previous = root.getSnapshot().activeId;
  const old: number[] = [];
  retire.mockImplementation(() => old.push(root.getSnapshot().activeId));
  local.create();
  local.dispose();
  expect(retire).not.toHaveBeenCalled();
  try {
    root.create();
    expect(old).toEqual([previous]);
    const current = root.getSnapshot().activeId;
    expect(current).not.toBe(previous);
    root.invalidateAll();
    expect(old.at(1)).toBe(current);
  } finally {
    root.dispose();
  }
});

test('the committed root owner retires when the native route covers Overview and gets a new epoch on return', async () => {
  const original = NativeModules.ConversationExecutionModule;
  const nav = createNavigationController<'root' | 'conversation-history'>(
    'root',
  );
  const seen: string[] = [];
  NativeModules.ConversationExecutionModule = {
    ...original,
    retirePhotoRouteGeneration: jest.fn(() => seen.push('retired')),
  };
  const host = await renderHook(() => usePhotoRootNavigation(nav));
  const unsubscribe = nav.subscribe(() =>
    seen.push(nav.getSnapshot().currentRoute.name),
  );
  try {
    await act(async () => {
      nav.push('conversation-history');
    });
    expect(seen).toEqual(['retired', 'conversation-history']);
    const current = nav.getSnapshot().currentRoute;
    const stop = nav.registerLeaveGuard(current.key, async () => true);
    try {
      await act(async () => {
        await nav.requestBack();
      });
      expect(seen).toEqual([
        'retired',
        'conversation-history',
        'conversation-history',
        'retired',
        'root',
      ]);
    } finally {
      stop();
    }
  } finally {
    unsubscribe();
    await host.unmount();
    NativeModules.ConversationExecutionModule = original;
  }
});
