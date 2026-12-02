import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useVoiceCatalog } from '../useVoiceCatalog';

const mockVoice = {
  accountStatus: async () => ({ connected: true, revision: 1 }),
  accountRevisionMatches: (revision: number) => revision === 1,
  loadDisplayModelCatalog: async () => ['gpt-live-1.1', 'gpt-6-luna'],
  discoverModels: jest.fn<
    Promise<{ revision: number; ids: string[] }>,
    [signal: AbortSignal]
  >(),
  subscribe: () => () => {},
};

jest.mock('../../agent/execution/ModelSettingsServices', () => ({
  useModelSettingsServices: () => ({ voice: mockVoice }),
}));

test('expires a held refresh and ignores its result after a successful retry', async () => {
  jest.useFakeTimers();
  let resolveLate!: (result: { revision: number; ids: string[] }) => void;
  mockVoice.discoverModels.mockReturnValueOnce(
    new Promise(resolve => {
      resolveLate = resolve;
    }),
  );
  const { result, unmount } = await renderHook(() => useVoiceCatalog());
  try {
    await waitFor(() => expect(result.current.toolIds).toEqual(['gpt-6-luna']));
    await act(() => {
      result.current.refresh();
    });
    expect(result.current.busy).toBe(true);
    const [signal] = mockVoice.discoverModels.mock.calls[0]!;

    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(signal.aborted).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(result.current.fresh).toBe(false);
    expect(result.current.toolIds).toEqual(['gpt-6-luna']);
    expect(result.current.message).toMatch(/네트워크 연결/);

    mockVoice.discoverModels.mockResolvedValueOnce({
      revision: 1,
      ids: ['gpt-live-1.1', 'gpt-6-sol'],
    });
    await act(() => result.current.refresh());
    expect(result.current.fresh).toBe(true);
    expect(result.current.toolIds).toEqual(['gpt-6-sol']);

    await act(() =>
      resolveLate({ revision: 1, ids: ['gpt-live-1.1', 'gpt-6-luna'] }),
    );
    expect(result.current.fresh).toBe(true);
    expect(result.current.toolIds).toEqual(['gpt-6-sol']);
  } finally {
    await unmount();
    jest.useRealTimers();
  }
});
