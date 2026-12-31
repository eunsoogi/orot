import { act, render, screen } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import { installConversationExecution } from '../../../test-support/installConversationExecution';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
const mockPosition = {
  preserve: jest.fn(),
  restore: jest.fn(),
  capture: jest.fn(),
};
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
    let available = true;
    const protectedDataAvailable = jest.fn(async () => available);
    const addListener = jest.fn();
    const restoreExecution = installConversationExecution(
      protectedDataAvailable,
      { addListener },
    );
    // Storage observes the native module and its emitted protection event,
    // not the higher-level Conversation execution adapter.
    const protection = (next: boolean) => {
      available = next;
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'protectedData',
        available,
      });
    };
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
      const row = await screen.findByText(memory.text);
      expect(row).toBeVisible();
      if (interruption === 'lock' || interruption === 'none')
        load.mockRejectedValueOnce(new Error('unexpected passive read'));
      await act(async () => phase('inactive'));
      await act(async () => phase('background'));
      expect(screen.getByText(memory.text)).toBeTruthy();
      if (interruption === 'lock') {
        expect(addListener).toHaveBeenCalledWith(
          'ConversationExecutionChanged',
        );
        await act(async () => protection(false));
        expect(screen.getByText(memory.text)).toBe(row);
        expect(row).toBeVisible();
        await act(async () => protection(true));
        expect(screen.getByText(memory.text)).toBe(row);
        expect(row).toBeVisible();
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
      if (interruption === 'lock' || interruption === 'none')
        expect(screen.queryByText('다시 시도')).toBeNull();
      if (interruption === 'source deletion')
        expect(screen.queryByText(memory.text)).toBeNull();
      else expect(screen.getByText(memory.text)).toBeTruthy();
      // A legacy owner without isRetained that loses the route is a new
      // route entry, which reads once; retained tabs never do.
      expect(load).toHaveBeenCalledTimes(interruption === 'owner ABA' ? 2 : 1);
      expect(protectedDataAvailable).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      restoreExecution();
      app.mockRestore();
      AppState.currentState = before;
    }
  },
);
