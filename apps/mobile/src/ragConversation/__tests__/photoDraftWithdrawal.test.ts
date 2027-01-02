import {
  cancelPhotoOnLostOwner,
  photoDraftWithdrawal,
} from '../unsentComposer';
import type { ConversationSession } from '../conversationSessionTypes';

// Only the exact session/selection state is consulted by this owner predicate.
test.each([
  [1, false, false, undefined, false, false],
  [2, false, false, undefined, false, false],
  [2, true, false, undefined, false, true],
  [1, true, false, undefined, false, false],
  [1, true, true, undefined, false, true],
  [2, false, false, false, false, true],
  [2, true, true, false, true, false],
] as const)(
  'selection withdrawal at active %s (pending %s, lost prompt %s, selection %s, quarantined %s)',
  (activeId, pending, promptLost, unchanged, quarantined, expected) => {
    const origin = {
      id: 1,
      modelSelectionPending: pending,
      quarantined,
    } as ConversationSession;
    const snapshot = { activeId, sessions: [origin] };
    expect(
      photoDraftWithdrawal(
        {
          getSnapshot: () => snapshot,
          selectionUnchanged:
            unchanged === undefined ? undefined : () => unchanged,
        },
        1,
        promptLost,
      ),
    ).toBe(expected);
  },
);

test('a removed origin cannot return photos through a changed selection', () => {
  const getSnapshot = () => ({ activeId: 2, sessions: [] });
  expect(
    photoDraftWithdrawal(
      { getSnapshot, selectionUnchanged: () => false },
      1,
      true,
    ),
  ).toBe(false);
});

// Distinguish the actual action path without starting any extra cancellation.
test.each([
  [true, false, false, false],
  [false, true, true, false],
  [true, true, true, false],
  [false, false, false, true],
] as const)(
  'existing owner cancellation (retained %s, selection pending %s)',
  (retained, pending, withdraws, aborts) => {
    const origin = {
      id: 1,
      modelSelectionPending: pending,
    } as ConversationSession;
    const getSnapshot = () => ({
      activeId: pending && !retained ? 2 : 1,
      sessions: [origin],
    });
    const controller = new AbortController();
    const withdraw = jest.fn();
    cancelPhotoOnLostOwner(
      {
        store: { getSnapshot, selectionUnchanged: undefined },
        sessionId: 1,
        action: { controller, withdraw },
      },
      () => retained,
      () => retained && pending,
    )();
    expect(withdraw).toHaveBeenCalledTimes(Number(withdraws));
    expect(controller.signal.aborted).toBe(aborts);
  },
);
