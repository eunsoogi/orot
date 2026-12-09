import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { loadOverviewMetrics } from './metricLoader';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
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
  loadOverviewMetrics: jest.fn(),
}));
jest.mock('./selectedOverviewSnapshot', () =>
  jest.requireActual('../testSupport/overviewSnapshotMock').snapshotMock(),
);

type Loaded = Awaited<ReturnType<typeof loadOverviewMetrics>>;

test('a replaced read that fails late does not fail the current read', async () => {
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation(() => ({ remove: jest.fn() }));
  let failOld!: (error: Error) => void;
  let finishNew!: (result: Loaded) => void;
  jest
    .mocked(loadOverviewMetrics)
    .mockReturnValueOnce(
      new Promise<Loaded>((_resolve, reject) => {
        failOld = reject;
      }),
    )
    .mockReturnValueOnce(
      new Promise<Loaded>(resolve => {
        finishNew = resolve;
      }),
    );
  const hook = await renderHook(() => useOverviewMetrics());
  await waitFor(() => expect(loadOverviewMetrics).toHaveBeenCalledTimes(1));
  expect(hook.result.current.state).toBe('loading');

  await act(async () => hook.result.current.retry());
  await waitFor(() => expect(loadOverviewMetrics).toHaveBeenCalledTimes(2));
  // The first read was replaced; its late failure belongs to no one.
  await act(async () => failOld(new Error('storage unavailable')));
  expect(hook.result.current.state).toBe('loading');

  await act(async () => finishNew({ metrics: {}, quantityTruncated: false }));
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  await hook.unmount();
  subscription.mockRestore();
});
