import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { mountVisitDeletionScope } from '../test-support/overviewVisitDeletionScopeFixture';
import { savedOnPreviousConversation } from '../test-support/overviewVisitGeneratedParent';

jest.mock(
  '../src/appointmentReminders/appointmentReminderDefaultLoader',
  () => ({ defaultReminderAppointmentLoader: jest.fn() }),
);
jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

let originalPhase = AppState.currentState;
beforeEach(() => {
  originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.useRealTimers();
});

/** Deleting a conversation (hide, then finalize) removes saved questions
 * that rest on it in SQLite; the card follows that commit event and keeps
 * questions when another conversation is deleted. */
test.each([
  ['the cited conversation during the first read', 'during', false],
  ['the cited conversation after the card is shown', 'after', false],
  ['another conversation after the card is shown', 'other', true],
] as const)(
  'a saved Visit on a previous conversation after deleting %s',
  async (_name, when, kept) => {
    const parent = savedOnPreviousConversation(remove =>
      when === 'during' ? remove() : undefined,
    );
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    try {
      if (when !== 'during') {
        await waitFor(() => expect(f.body()).not.toBeNull());
        await act(async () => {
          await parent.remove(
            when === 'after' ? 'parent-session' : 'second-session',
          );
        });
      }
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(await f.saved.records.list('visit_question')).toHaveLength(
        kept ? 1 : 0,
      );
      expect(!!f.body()).toBe(kept);
    } finally {
      await f.close();
    }
  },
);

/** Hiding a conversation keeps its rows (it can be undone) but its previous
 * AI results cannot be read: the card follows the loader, and comes back on
 * undo. Hiding another conversation reads nothing. */
test.each([
  ['the cited conversation', 'parent-session', false],
  ['another conversation', 'second-session', true],
] as const)(
  'a shown saved Visit on a previous conversation after hiding %s, then undoing it',
  async (_name, session, kept) => {
    const parent = savedOnPreviousConversation();
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    const settle = () =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
    try {
      await waitFor(() => expect(f.body()).not.toBeNull());
      const before = f.reads();
      let undo!: () => Promise<unknown>;
      await act(async () => {
        undo = await parent.hide(session);
      });
      await settle();
      expect(!!f.body()).toBe(kept);
      if (kept) expect(f.reads()).toEqual(before);
      await act(async () => {
        await undo();
      });
      await settle();
      expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      expect(f.body()).not.toBeNull();
      if (kept) expect(f.reads()).toEqual(before);
    } finally {
      await f.close();
    }
  },
);

test.each([
  ['the cited conversation', 'parent-session', false],
  ['another conversation', 'second-session', true],
] as const)(
  'a saved Visit read overlapped by hiding %s is shown only when it can still be read',
  async (_name, session, kept) => {
    const parent = savedOnPreviousConversation((_remove, hide) =>
      hide(session),
    );
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    try {
      await waitFor(() => expect(f.reads().saved).toBeGreaterThan(0));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(!!f.body()).toBe(kept);
      if (kept) expect(f.reads().saved).toBe(1);
    } finally {
      await f.close();
    }
  },
);

test('a saved Visit unavailable while its conversation is hidden reads nothing when another one is hidden', async () => {
  const parent = savedOnPreviousConversation();
  const f = await mountVisitDeletionScope('saved', {
    afterSave: parent.afterSave,
  });
  const settle = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
  try {
    await waitFor(() => expect(f.body()).not.toBeNull());
    let undo!: () => Promise<unknown>;
    await act(async () => {
      undo = await parent.hide('parent-session');
    });
    await settle();
    expect(f.body()).toBeNull();
    const hidden = f.reads();
    await act(async () => {
      await parent.hide('second-session');
    });
    await settle();
    expect(f.reads()).toEqual(hidden);
    await act(async () => {
      await undo();
    });
    await settle();
    expect(f.body()).not.toBeNull();
  } finally {
    await f.close();
  }
});

/** Hiding another conversation, during the first read or after it, costs
 * a Visit hidden from the start no further read. */
test.each([false, true])(
  'a saved Visit hidden from the start reads once when another conversation is hidden (during its first read: %s), and returns on undo',
  async during => {
    const parent = savedOnPreviousConversation(undefined, true);
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
      duringFirstRead: during ? () => parent.hide('second-session') : undefined,
    });
    const settle = () =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
    try {
      await waitFor(() => expect(f.reads().saved).toBeGreaterThan(0));
      await settle();
      expect(f.body()).toBeNull();
      if (!during)
        await act(async () => {
          await parent.hide('second-session');
        });
      await settle();
      expect(f.reads().saved).toBe(1);
      await act(async () => {
        await parent.undoStart();
      });
      await settle();
      expect(f.body()).not.toBeNull();
    } finally {
      await f.close();
    }
  },
);

/** A question moved to a new conversation is read again; hiding that new
 * conversation during the read, then undoing it, shows the moved question. */
test.each([false, true])(
  'a saved Visit moved to a new conversation returns when its hide is undone (hidden during the read: %s)',
  async overlap => {
    const parent = savedOnPreviousConversation();
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    const settle = () =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
    const { notifyReviewedQuestionCommit } = jest.requireActual(
      '../src/agent/visitQuestions/reviewedQuestionCommits',
    );
    const moved = () => screen.queryByText('Synthetic new question');
    try {
      await waitFor(() => expect(f.body()).not.toBeNull());
      await parent.cite('new-session');
      let undo!: () => Promise<unknown>;
      if (overlap)
        parent.onNextRead(async () => {
          undo = await parent.hide('new-session');
        });
      const [question] = await f.saved.records.list('visit_question');
      await act(async () => {
        notifyReviewedQuestionCommit(question!.appointmentId);
      });
      await settle();
      if (!overlap) {
        expect(moved()).not.toBeNull();
        await act(async () => {
          undo = await parent.hide('new-session');
        });
        await settle();
      }
      expect(moved()).toBeNull();
      await act(async () => {
        await undo();
      });
      await settle();
      expect(moved()).not.toBeNull();
    } finally {
      await f.close();
    }
  },
);
