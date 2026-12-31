import { createEmptyConversation } from '../conversationEmptySession';
import type { ConversationSession } from '../conversationSessionTypes';
import { finishConversationReply } from '../finishConversationLiveRequest';

function fixture(before: Partial<ConversationSession> = {}) {
  let session: ConversationSession = {
    ...createEmptyConversation(1),
    busy: true,
    restoreFailed: true,
    modelSelectionAdmissionRevision: 1,
    ...before,
  };
  let epoch: number | undefined = 1;
  const retry = jest.fn(async () => {});
  let afterUpdate = () => {};
  return {
    retry,
    session: () => session,
    replace: (change: Partial<ConversationSession>) => {
      session = { ...session, ...change };
    },
    changeEpoch: (changed?: number) => {
      epoch = changed;
    },
    afterUpdate: (callback: () => void) => {
      afterUpdate = callback;
    },
    finish: (ended = true) =>
      finishConversationReply(
        {
          find: () => session,
          update: (_id, change) => {
            session = { ...session, ...change };
            afterUpdate();
          },
          activeSelection: () => epoch,
          retryFailedHistory: retry,
        },
        1,
        new AbortController(),
        { busy: false, requestActivity: null },
        ended,
      ),
  };
}

test('the normal owned terminal edge retries initial history once, not a subsequent idle update', () => {
  const f = fixture();
  f.finish();
  f.finish();
  expect(f.retry).toHaveBeenCalledTimes(1);
  expect(f.retry).toHaveBeenCalledWith(1);
});

test.each<Partial<ConversationSession>>([
  { busy: false },
  { restoreFailed: false, historyLoadFailed: true },
  { restoring: true },
  { preparingSend: true },
  { quarantined: true },
  { leaseRefreshRequired: true },
])('does not retry unrelated or already owned history work: %o', change => {
  const f = fixture(change);
  f.finish();
  expect(f.retry).not.toHaveBeenCalled();
});

test('a concurrent explicit retry admitted during terminal publication owns the read', () => {
  const f = fixture();
  f.afterUpdate(() => f.replace({ restoring: true, restoreFailed: false }));
  f.finish();
  expect(f.retry).not.toHaveBeenCalled();
});

test.each([2, undefined])(
  'a selection loss or ABA at terminal publication retires automatic recovery (%s)',
  epoch => {
    const f = fixture();
    f.afterUpdate(() => f.changeEpoch(epoch));
    f.finish();
    expect(f.retry).not.toHaveBeenCalled();
  },
);

test('a selected model revision replaced during terminal publication cannot retry its predecessor', () => {
  const f = fixture();
  f.afterUpdate(() => f.replace({ modelSelectionAdmissionRevision: 2 }));
  f.finish();
  expect(f.retry).not.toHaveBeenCalled();
});

test('a paused or unowned outcome settles without triggering a retry', () => {
  const f = fixture();
  f.finish(false);
  expect(f.session().busy).toBe(false);
  expect(f.retry).not.toHaveBeenCalled();
});
