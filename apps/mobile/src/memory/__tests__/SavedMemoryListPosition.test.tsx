import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
const mockPosition = {
  preserve: jest.fn(),
  restore: jest.fn(),
  capture: jest.fn(() => (current: () => boolean) => {
    if (current()) mockPosition.restore();
  }),
};
const mockProtected = {
  bridgeAvailable: true,
  protectedDataAvailable: jest.fn(async () => true),
  subscribe: jest.fn(),
};
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => mockProtected,
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollPosition: () => mockPosition,
}));
const memory = {
  id: 'synthetic',
  text: 'Synthetic row',
  kind: 'preference' as const,
  createdAt: 1000,
  provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
};
test('preserves before push and restores the same retained list on Back', async () => {
  AppState.currentState = 'active';
  jest.mocked(AppState.addEventListener).mockReturnValue({ remove: jest.fn() });
  let complete!: (rows: (typeof memory)[]) => void;
  const load = jest
    .fn()
    .mockResolvedValueOnce([memory])
    .mockImplementationOnce(
      () =>
        new Promise(done => {
          complete = done;
        }),
    );
  const open = jest.fn(() =>
    expect(mockPosition.capture).toHaveBeenCalledWith(true),
  );
  const view = await render(
    <SavedMemoryBrowser load={load} onOpenMemory={open} />,
  );
  await fireEvent.press(screen.getByText(memory.text));
  expect(open).toHaveBeenCalledWith(memory.id);
  await view.rerender(
    <SavedMemoryBrowser load={load} onOpenMemory={open} active={false} />,
  );
  mockPosition.restore.mockClear();
  await view.rerender(
    <SavedMemoryBrowser load={load} onOpenMemory={open} active />,
  );
  // Back shows the same retained list at once; it does not reread it.
  expect(screen.getByText(memory.text)).toBeTruthy();
  expect(mockPosition.restore).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(complete).toBeUndefined();
});

test.each(['none', 'lock', 'owner ABA', 'source deletion'] as const)(
  'keeps the same list through suspension without rereading: %s',
  async interruption => {
    const before = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<
      Parameters<typeof AppState.addEventListener>[1]
    >();
    const app = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_kind, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      });
    const protectionListeners = new Set<
      (event: { kind: 'protectedData'; available: boolean }) => void
    >();
    mockProtected.subscribe.mockImplementation(listener => {
      protectionListeners.add(listener);
      return () => {
        protectionListeners.delete(listener);
      };
    });
    const protection = (available: boolean) => {
      for (const listener of [...protectionListeners])
        listener({ kind: 'protectedData', available });
    };
    mockProtected.protectedDataAvailable.mockClear();
    const phase = (next: 'inactive' | 'background' | 'active') => {
      AppState.currentState = next;
      for (const listener of [...listeners]) listener(next);
    };
    let current = true;
    const ownerListeners = new Set<() => void>();
    const owner = {
      isCurrent: () => current,
      subscribe: (listener: () => void) => {
        ownerListeners.add(listener);
        return () => {
          ownerListeners.delete(listener);
        };
      },
    };
    const load = jest.fn().mockResolvedValue([memory]);
    const view = await render(
      <SavedMemoryBrowser load={load} ownership={owner} />,
    );
    try {
      expect(await screen.findByText(memory.text)).toBeTruthy();
      await act(async () => phase('inactive'));
      await act(async () => phase('background'));
      expect(screen.getByText(memory.text)).toBeTruthy();
      if (interruption === 'lock') {
        await act(async () => protection(false));
        await act(async () => protection(true));
      }
      if (interruption === 'owner ABA')
        await act(async () => {
          current = false;
          for (const listener of ownerListeners) listener();
          current = true;
          for (const listener of ownerListeners) listener();
        });
      if (interruption === 'source deletion')
        await act(async () => notifyLocalSourceDeleted('local'));
      await act(async () => phase('active'));
      if (interruption === 'source deletion')
        expect(screen.queryByText(memory.text)).toBeNull();
      else expect(screen.getByText(memory.text)).toBeTruthy();
      // A legacy owner without isRetained that loses the route is a new
      // route entry, which reads once; retained tabs never do.
      expect(load).toHaveBeenCalledTimes(interruption === 'owner ABA' ? 2 : 1);
      expect(mockProtected.protectedDataAvailable).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      app.mockRestore();
      AppState.currentState = before;
    }
  },
);
