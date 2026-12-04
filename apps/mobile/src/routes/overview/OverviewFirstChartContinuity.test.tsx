import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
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

test.each(['tab', 'inactive', 'background'] as const)(
  'keeps the first published chart when %s covers its pending read tail',
  async transition => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<(state: AppStateStatus) => void>();
    const subscription = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      });
    const phaseChange = (state: AppStateStatus) =>
      act(async () => {
        AppState.currentState = state;
        for (const listener of listeners) listener(state);
      });
    const read = jest.mocked(readIsolatedOverview);
    read.mockClear();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const chart = { metrics: {}, quantityTruncated: false };
    read.mockImplementationOnce(async (_date, _signal, publish) => {
      publish({ selection: ['sleep'], chart });
      await pending;
      return 'published';
    });
    const view = await renderHook(() => useOverviewMetrics());
    try {
      expect(view.result.current.state).toBe('ready');
      expect(view.result.current.selection).toEqual(['sleep']);
      if (transition === 'tab') {
        mockFocused = false;
        await view.rerender(undefined);
        mockFocused = true;
        await view.rerender(undefined);
      } else {
        await phaseChange(transition);
        expect(view.result.current.state).toBe('ready');
        expect(view.result.current.selection).toEqual(['sleep']);
        await phaseChange('active');
      }
      expect(view.result.current.state).toBe('ready');
      expect(view.result.current.selection).toEqual(['sleep']);
      expect(read).toHaveBeenCalledTimes(1);
      await act(async () => finish());
      expect(view.result.current.state).toBe('ready');
      expect(view.result.current.selection).toEqual(['sleep']);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => finish());
      await view.unmount();
      mockFocused = true;
      subscription.mockRestore();
      AppState.currentState = phase;
    }
  },
);
