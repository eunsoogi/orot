import { act, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';

/** Install before the card mounts. The returned check leaves the app, locks and
 * returns, and expects the same card with the same text nodes at each step. */
export function watchAppSwitches() {
  const listeners = new Set<(phase: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, listener) => {
      if (event === 'change') listeners.add(listener);
      return { remove: () => listeners.delete(listener) } as never;
    });
  return async function expectShownThroughout(
    texts: readonly string[],
    emit: (event: ConversationExecutionEvent) => void,
  ) {
    expect(listeners.size).toBeGreaterThan(0);
    const shown = texts.map(text => screen.getByText(text));
    const card = JSON.stringify(screen.toJSON());
    const unchanged = () => {
      for (const node of shown) {
        expect(screen.getByText(node.props.children)).toBe(node);
        expect(node).toBeVisible();
      }
      expect(JSON.stringify(screen.toJSON())).toBe(card);
    };
    const move = async (phase: AppStateStatus) => {
      await act(async () => {
        AppState.currentState = phase;
        for (const listener of [...listeners]) listener(phase);
        emit({ kind: phase === 'active' ? 'foreground' : 'phase' });
      });
      unchanged();
    };
    const lock = async (available: boolean) => {
      await act(async () => emit({ kind: 'protectedData', available }));
      unchanged();
    };
    await move('inactive');
    await move('active');
    await move('inactive');
    await move('background');
    await lock(false);
    await lock(true);
    await move('active');
  };
}
