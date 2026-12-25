import { unsentQuestions } from '../conversationSendPreparations';
import type { ConversationSession } from '../conversationSessionTypes';

function makeSession(
  overrides: Partial<ConversationSession> = {},
): ConversationSession {
  return {
    id: 1,
    draft: 'Synthetic question',
    messages: [],
    busy: false,
    error: '',
    ...overrides,
  } as ConversationSession;
}

describe('unsentQuestions boundary guards', () => {
  test('does not run beforeSend when another conversation became current before an unsent failure', async () => {
    let activeId = 1;
    const session = makeSession();
    const beforeSend = jest.fn(async () => true);
    const update = jest.fn();
    const tracker = unsentQuestions({
      beforeSend,
      current: id => id === activeId,
      find: id => (id === 1 ? session : undefined),
      update,
    });
    const tracked = tracker.track(1, async () => ({
      status: 'failure',
      kind: 'cancelled',
      message: 'Synthetic cancellation',
    }));
    const controller = new AbortController();
    // Simulate switching to another conversation before the bound sender settles.
    const checkedSender = tracked.checked(async (...args) => {
      activeId = 2;
      return tracked.sender(...args);
    });

    const outcome = await checkedSender(
      'Synthetic question',
      [],
      controller.signal,
    );
    expect(outcome.status).toBe('failure');
    expect(beforeSend).not.toHaveBeenCalled();
    tracked.settle();
    expect(update).not.toHaveBeenCalled();
  });

  test('does not return the unsent question while the session is still busy saving an answer', () => {
    const session = makeSession({ busy: true, draft: '' });
    const update = jest.fn();
    const tracker = unsentQuestions({
      current: () => true,
      find: id => (id === 1 ? session : undefined),
      update,
    });
    tracker.track(1, async () => ({
      status: 'failure',
      kind: 'cancelled',
      message: 'Synthetic cancellation',
    }));

    expect(tracker.returnUnsent(1)).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
