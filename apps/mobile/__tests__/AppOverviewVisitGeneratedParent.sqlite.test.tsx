import '../test-support/mocks/backupReady';
import '../test-support/mocks/conversationExecution';
import '../test-support/mocks/safeArea';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testSupport/persistenceFixtures';
import { mountVisitDeletionScope } from '../test-support/overviewVisitDeletionScopeFixture';
import { savedOnPreviousConversation } from '../test-support/overviewVisitGeneratedParent';

jest.mock(
  '../src/appointmentReminders/appointmentReminderDefaultLoader',
  () => ({ defaultReminderAppointmentLoader: jest.fn() }),
);

const mountOn = (parent: ReturnType<typeof savedOnPreviousConversation>) =>
  mountVisitDeletionScope('saved', {
    afterSave: parent.afterSave,
    duringEveryRead: parent.duringRead,
  });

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

/** Deleting a conversation (hide, then finalize) leaves the saved questions
 * that rest on it, and the card keeps showing them. */
test.each([
  ['the cited conversation during the first read', 'during'],
  ['the cited conversation after the card is shown', 'after'],
  ['another conversation after the card is shown', 'other'],
] as const)(
  'a saved Visit on a previous conversation after deleting %s',
  async (_name, when) => {
    const parent = savedOnPreviousConversation(remove =>
      when === 'during' ? remove() : undefined,
    );
    const f = await mountOn(parent);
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
      expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      expect(f.body()).not.toBeNull();
    } finally {
      await f.close();
    }
  },
);

/** Hiding a conversation, and undoing it, leaves the saved questions that rest
 * on it on the card. Hiding another conversation reads nothing. */
test.each([
  ['the cited conversation', 'parent-session', false],
  ['another conversation', 'second-session', true],
] as const)(
  'a shown saved Visit on a previous conversation after hiding %s, then undoing it',
  async (_name, session, unrelated) => {
    const parent = savedOnPreviousConversation();
    const f = await mountOn(parent);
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
      expect(f.body()).not.toBeNull();
      if (unrelated) expect(f.reads()).toEqual(before);
      await act(async () => {
        await undo();
      });
      await settle();
      expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      expect(f.body()).not.toBeNull();
      if (unrelated) expect(f.reads()).toEqual(before);
    } finally {
      await f.close();
    }
  },
);

test.each([
  ['the cited conversation', 'parent-session', false],
  ['another conversation', 'second-session', true],
] as const)(
  'a saved Visit read overlapped by hiding %s is still shown',
  async (_name, session, unrelated) => {
    const parent = savedOnPreviousConversation((_remove, hide) =>
      hide(session),
    );
    const f = await mountOn(parent);
    try {
      await waitFor(() => expect(f.reads().saved).toBeGreaterThan(0));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(f.body()).not.toBeNull();
      if (unrelated) expect(f.reads().saved).toBe(1);
    } finally {
      await f.close();
    }
  },
);

test('a saved Visit whose conversation is hidden stays and reads nothing when another one is hidden', async () => {
  const parent = savedOnPreviousConversation();
  const f = await mountOn(parent);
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
    expect(f.body()).not.toBeNull();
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
 * a Visit whose conversation was hidden from the start no further read. */
test.each([false, true])(
  'a saved Visit whose conversation was hidden from the start reads once when another one is hidden (during its first read: %s), and stays on undo',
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
      expect(f.body()).not.toBeNull();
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
 * conversation during the read, then undoing it, keeps the moved question. */
test.each([false, true])(
  'a saved Visit moved to a new conversation stays when that is hidden and undone (hidden during the read: %s)',
  async overlap => {
    const parent = savedOnPreviousConversation();
    const f = await mountOn(parent);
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
      expect(moved()).not.toBeNull();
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
