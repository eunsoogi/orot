import type { ReactNode } from 'react';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { loadOverviewMetrics } from './metricLoader';
import { useOverviewMetrics } from './useOverviewMetrics';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(async () => 'unavailable'),
  openLocalStorage: async () => ({
    getSyncCheckpoint: async () => null,
    transaction: async (operation: (writer: unknown) => Promise<void>) =>
      operation({ putSyncCheckpoint: async () => undefined }),
  }),
  openLocalAgentMemoryDatabase: async () => ({}),
}));
jest.mock('./metricLoader', () => ({
  loadOverviewMetrics: jest.fn(async () => ({
    metrics: {},
    quantityTruncated: false,
  })),
}));
jest.mock('./selectedOverviewSnapshot', () =>
  jest.requireActual('../testSupport/overviewSnapshotMock').snapshotMock(),
);

test('does not dispatch a fresh compatibility read while the mounted Overview is covered', async () => {
  let exposed = true;
  let finish!: (result: 'unavailable') => void;
  const pending = new Promise<'unavailable'>(resolve => {
    finish = resolve;
  });
  const isolated = jest.mocked(readIsolatedOverview);
  isolated.mockClear().mockReturnValueOnce(pending);
  const fallback = jest.mocked(loadOverviewMetrics);
  fallback
    .mockReset()
    .mockResolvedValue({ metrics: {}, quantityTruncated: false });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <ConversationOverviewVisibility.Provider value={exposed}>
        {children}
      </ConversationOverviewVisibility.Provider>
    );
  }
  const view = await renderHook(() => useOverviewMetrics(), {
    wrapper: Wrapper,
  });
  try {
    await waitFor(() => expect(isolated).toHaveBeenCalledTimes(1));
    exposed = false;
    await view.rerender(undefined);
    await act(async () => finish('unavailable'));
    expect(fallback).not.toHaveBeenCalled();
    exposed = true;
    await view.rerender(undefined);
    await waitFor(() => expect(view.result.current.state).toBe('ready'));
    expect(fallback).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});
