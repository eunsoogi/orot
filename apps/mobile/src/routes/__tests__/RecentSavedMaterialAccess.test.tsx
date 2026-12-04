import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { useAppRootTab } from '../useAppRootTab';
import { useRecentSavedMaterial } from '../useRecentSavedMaterial';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
const row: RecentMaterialRow = {
  key: 'memory:synthetic',
  id: 'manual-history:synthetic',
  origin: 'memory',
  createdAt: '2026-11-22T10:00:00.000Z',
};

test('rejects a held row selection and old callback after deletion before React commits', async () => {
  AppState.currentState = 'active';
  const available = jest.fn(async () => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: available,
    subscribe: jest.fn(() => jest.fn()),
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  const list = jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
  const { result } = await renderHook(() =>
    useRecentSavedMaterial(true, undefined, list),
  );
  expect(result.current.rows).toEqual([row]);

  const select = jest.fn();
  const oldOpen = result.current.open;
  // The open is held at its first await when the deletion commits.
  const opening = oldOpen(row, select);
  await act(async () => {
    notifyLocalSourceDeleted();
    await opening;
    await oldOpen(row, select);
  });
  expect(select).not.toHaveBeenCalled();
  expect(result.current.rows).toEqual([]);
  // An explicit open asks no app-side protection witness.
  expect(available).not.toHaveBeenCalled();
});

test('the first page reads the store without an app-side protection witness', async () => {
  AppState.currentState = 'active';
  const available = jest.fn(async () => false);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: available,
    subscribe: jest.fn(() => jest.fn()),
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  const list = jest.fn(async () => [row]);
  const { result } = await renderHook(() =>
    useRecentSavedMaterial(true, undefined, list),
  );
  expect(list).toHaveBeenCalledTimes(1);
  expect(result.current.rows).toEqual([row]);
  expect(result.current.state).toBe('ready');
  expect(available).not.toHaveBeenCalled();
});

test('a real first-read failure stays a failure with Retry', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(null);
  const list = jest.fn(async () => {
    throw new Error('Synthetic protected file unavailable');
  });
  const { result } = await renderHook(() =>
    useRecentSavedMaterial(true, undefined, list),
  );
  expect(result.current.rows).toEqual([]);
  expect(result.current.state).toBe('failed');
});

test('a native denial while paging keeps the displayed rows and asks no witness', async () => {
  AppState.currentState = 'active';
  const available = jest.fn(async () => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: available,
    subscribe: jest.fn(() => jest.fn()),
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  const list = jest.fn(async () => [row]);
  const { result } = await renderHook(() =>
    useRecentSavedMaterial(true, undefined, list, true),
  );
  expect(result.current.rows).toEqual([row]);
  available.mockRejectedValue(new Error('synthetic native failure'));
  const page = result.current.rows;
  await act(async () => {
    await result.current.loadMore();
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(result.current.rows[0]).toBe(page[0]);
  expect(result.current.state).toBe('ready');
  expect(available).not.toHaveBeenCalled();
});

test('an unmounted Records root cannot use a callback even if its shared stack key stays current', async () => {
  AppState.currentState = 'active';
  const available = jest.fn(async () => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: available,
    subscribe: jest.fn(() => jest.fn()),
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  const list = jest.fn(async () => [row]);
  const unchangedStackOwner = {
    isCurrent: () => true,
    subscribe: () => () => {},
  };
  const { result, unmount } = await renderHook(() =>
    useRecentSavedMaterial(true, unchangedStackOwner, list, true),
  );
  expect(result.current.rows).toEqual([row]);
  const { isRouteCurrent, open } = result.current;
  expect(isRouteCurrent()).toBe(true);
  await unmount();
  expect(isRouteCurrent()).toBe(false);
  const select = jest.fn();
  await open(row, select);
  expect(select).not.toHaveBeenCalled();
  expect(available).not.toHaveBeenCalled();
});

test.each(['overview', 'records'] as const)(
  'a held action cannot cross a synchronous tab switch ending in %s, even with the same stack key',
  async finalTab => {
    AppState.currentState = 'active';
    const available = jest.fn(async () => true);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      protectedDataAvailable: available,
      subscribe: jest.fn(() => jest.fn()),
      currentPhase: () => 'active',
      begin: jest.fn(),
      end: jest.fn(),
      isActive: jest.fn(),
    });
    const list = jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
    const owner = { isCurrent: () => true, subscribe: () => () => {} };
    const { result } = await renderHook(() => {
      const rootTab = useAppRootTab();
      return {
        rootTab,
        feed: useRecentSavedMaterial(
          true,
          owner,
          list,
          true,
          true,
          rootTab.recordsTabAuthority,
        ),
      };
    });
    await act(async () => {
      result.current.rootTab.selectActiveTab('records');
    });
    expect(result.current.feed.rows).toEqual([row]);
    const select = jest.fn();
    const lastRender = result.current.feed;
    const held = lastRender.open(row, select);
    await act(async () => {
      result.current.rootTab.selectActiveTab('overview');
      result.current.rootTab.selectActiveTab(finalTab);
      // No React render or native transition has run yet; the stack owner is unchanged.
      expect(owner.isCurrent()).toBe(true);
      expect(lastRender.isRouteCurrent()).toBe(false);
      await held;
      await lastRender.open(row, select);
    });
    expect(select).not.toHaveBeenCalled();
    expect(result.current.feed.rows).toEqual([]);
  },
);

test('a held catalog result from the previous Records epoch never repopulates the current page', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: jest.fn(() => jest.fn()),
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  let release!: (value: RecentMaterialRow[]) => void;
  const pending = new Promise<RecentMaterialRow[]>(resolve => {
    release = resolve;
  });
  const list = jest.fn().mockReturnValueOnce(pending).mockResolvedValue([]);
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  const { result } = await renderHook(() => {
    const tab = useAppRootTab();
    return {
      tab,
      feed: useRecentSavedMaterial(
        true,
        owner,
        list,
        true,
        true,
        tab.recordsTabAuthority,
      ),
    };
  });
  await act(async () => {
    result.current.tab.selectActiveTab('records');
  });
  expect(list).toHaveReturnedWith(pending);
  await act(async () => {
    result.current.tab.selectActiveTab('overview');
    result.current.tab.selectActiveTab('records');
    release([row]);
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(result.current.feed.rows).toEqual([]);
});
