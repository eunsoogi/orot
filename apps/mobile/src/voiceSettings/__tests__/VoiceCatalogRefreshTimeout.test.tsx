import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useVoiceCatalog } from '../useVoiceCatalog';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';

const mockVoice = {
  accountStatus: async () => ({ connected: true, revision: 1 }),
  accountRevisionMatches: (revision: number) => revision === 1,
  loadDisplayModelCatalog: jest.fn(),
  loadMenuResponsesCatalogProof: jest.fn(),
  refreshMenuResponsesCatalog: jest.fn(),
  discoverModels: jest.fn(),
  subscribe: () => () => {},
};

jest.mock('../voiceSettingsStore', () => ({
  get voiceSettingsStore() {
    return mockVoice;
  },
}));

jest.mock('../../agent/execution/ModelSettingsServices', () => ({
  useModelSettingsServices: () => ({ voice: mockVoice }),
}));

test('expires a held refresh and ignores its result after a successful retry', async () => {
  jest.useFakeTimers();
  const list = openAiCatalogRefreshFixture(mockVoice, {
    revision: 1,
    ids: ['gpt-live-1.1', 'gpt-6-luna'],
  });
  let resolveLate!: (result: { revision: number; ids: string[] }) => void;
  list.mockReturnValueOnce(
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
    const [signal, current] =
      mockVoice.refreshMenuResponsesCatalog.mock.calls[0]!;

    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(signal.aborted).toBe(true);
    expect(current()).toBe(false);
    expect(result.current.busy).toBe(false);
    expect(result.current.fresh).toBe(false);
    expect(result.current.toolIds).toEqual(['gpt-6-luna']);
    expect(result.current.message).toMatch(/네트워크 연결/);

    list.mockResolvedValueOnce({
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
    expect(mockVoice.discoverModels).not.toHaveBeenCalled();
    expect(mockVoice.loadDisplayModelCatalog).not.toHaveBeenCalled();
  } finally {
    await unmount();
    jest.useRealTimers();
  }
});
