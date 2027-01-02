import { overviewProfileReply } from './overviewProfileReply';
import { conversationLiveDisplayActions } from '../../ragConversation/conversationLiveDisplayActions';
import {
  conversationSessionErrorState,
  showsComposerNotice,
} from '../../ragConversation/conversationSessionErrorState';
import {
  getRagConversationCopy,
  getRagConversationFailureCopy,
} from '../../ragConversation/copy';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

const initialResponse = {
  callId: 'current-opening',
  text: 'An opening response',
};
const pendingMessage = { id: 1, activity: '', content: '', initialResponse };
const live = { pendingMessage, busy: true, error: '', messages: [] };

test('only a reviewed opening in the current eligible pending turn is visible', () => {
  expect(overviewProfileReply(live, true)).toEqual({
    type: 'opening',
    text: 'An opening response',
  });
  expect(
    overviewProfileReply({ ...live, pendingMessage: null }, true),
  ).toBeUndefined();
  expect(overviewProfileReply(live, false)).toBeUndefined();
  expect(
    overviewProfileReply(
      {
        ...live,
        pendingMessage: { ...pendingMessage, withholdHealthBody: true },
      },
      true,
    ),
  ).toBeUndefined();
  expect(
    overviewProfileReply(
      {
        ...live,
        pendingMessage: {
          ...pendingMessage,
          initialResponse: { ...initialResponse, source: 'receipt' },
        },
      },
      true,
    ),
  ).toBeUndefined();
});

test('shows the existing error once rather than retaining the old opening', () => {
  const failed = { ...live, error: 'Existing Conversation failure' };
  expect(overviewProfileReply(failed, true)).toEqual({
    type: 'error',
    text: failed.error,
  });
  expect(overviewProfileReply(failed, false)).toBeUndefined();
  expect(
    overviewProfileReply(
      { ...failed, errorSurface: 'composerPreflight' },
      true,
    ),
  ).toBeUndefined();
  expect(
    overviewProfileReply(
      { ...failed, errorSurface: 'acceptedPhotoFailure' },
      true,
    ),
  ).toEqual({
    type: 'error',
    text: failed.error,
  });
});

test('dismissing or typing handles an accepted photo failure and clears preflight warnings', () => {
  const { editDraft, update } = conversationSessionErrorState;
  const apply = (s: ConversationSession, c: Partial<ConversationSession>) =>
    update({ activeId: 1, sessions: [s] }, 1, c).sessions[0]!;
  const msg = 'Photo send failed';
  let s = {
    ...live,
    id: 1,
    busy: false,
    pendingMessage: null,
    draft: 'Initial',
    error: msg,
    errorSurface: 'acceptedPhotoFailure',
  } as unknown as ConversationSession;
  const { dismissError } = conversationLiveDisplayActions(
    () => 1,
    () => s,
    (_id, c) => {
      s = apply(s, c);
    },
  );
  expect(overviewProfileReply(s, true)).toEqual({ type: 'error', text: msg });
  dismissError(1);
  expect([s.error, s.errorSurface]).toEqual([msg, 'acceptedPhotoNotice']);
  expect(overviewProfileReply(s, true)).toBeUndefined();
  expect(apply(s, editDraft(s, 'Edited')).error).toBe('');
  s = apply(s, { error: msg, errorSurface: 'acceptedPhotoFailure' });
  s = apply(s, editDraft(s, 'Next draft'));
  expect([s.errorSurface, showsComposerNotice(s.errorSurface)]).toEqual([
    'acceptedPhotoBubble',
    false,
  ]);
  expect(overviewProfileReply(s, true)).toEqual({ type: 'error', text: msg });
  s = apply(s, editDraft(s, 'Another draft'));
  expect(s.errorSurface).toBe('acceptedPhotoBubble');
  dismissError(1);
  expect([s.error, s.errorSurface]).toEqual(['', undefined]);
});

test('shows only a live exact interruption and never stopped, restored, or completed prose', () => {
  const interrupted = {
    id: 1,
    role: 'assistant',
    content: 'Abandoned partial answer',
    activity: 'Existing interruption copy',
    incomplete: true,
    interruptionReason: 'provider-failed',
  } as const;
  const terminal = { ...live, busy: false, pendingMessage: null };
  const replies = (messages: ConversationSession['messages']) =>
    overviewProfileReply({ ...terminal, messages }, true);
  expect(replies([interrupted])).toEqual({
    type: 'error',
    text: interrupted.activity,
  });
  // Blank progress: a failed answer is not told as an interruption.
  expect(replies([{ ...interrupted, activity: ' ' }])).toEqual({
    type: 'error',
    text: getRagConversationFailureCopy('unavailable'),
  });
  expect(
    replies([
      {
        ...interrupted,
        activity: ' ',
        interruptionReason: 'process-interrupted',
      },
    ]),
  ).toEqual({
    type: 'error',
    text: getRagConversationCopy().progressInterrupted,
  });
  expect(replies([{ ...interrupted, restoredHistory: true }])).toBeUndefined();
  expect(
    replies([{ ...interrupted, interruptionReason: 'user-stopped' }]),
  ).toBeUndefined();
  expect(
    replies([
      interrupted,
      { id: 2, role: 'assistant', content: 'Final answer' },
    ]),
  ).toBeUndefined();
});

test('a tap puts away only the interruption that is on screen', () => {
  const interruption = (id: number) =>
    ({
      id,
      role: 'assistant',
      content: '',
      activity: `Interruption ${id}`,
      incomplete: true,
      interruptionReason: 'protected-data',
    }) as const;
  let session = {
    ...live,
    busy: false,
    pendingMessage: null,
    messages: [interruption(1)],
  } as unknown as ConversationSession;
  const update = (_id: number, change: Partial<ConversationSession>) => {
    session = { ...session, ...change };
  };
  const { dismissError } = conversationLiveDisplayActions(
    () => 1,
    () => session,
    update,
  );
  expect(overviewProfileReply(session, true)?.text).toBe('Interruption 1');
  dismissError(1);
  expect(overviewProfileReply(session, true)).toBeUndefined();
  expect(session.messages).toHaveLength(1);
  update(1, { messages: [interruption(1), interruption(2)] });
  expect(overviewProfileReply(session, true)?.text).toBe('Interruption 2');
});

test('accepts a live plain final only while its exact identity is not dismissed', () => {
  const final = {
    id: 2,
    role: 'assistant',
    content: 'Ordinary',
    overviewPlainFinal: true,
  } as const;
  const input = {
    ...live,
    busy: false,
    pendingMessage: null,
    messages: [final],
  };
  expect(overviewProfileReply(input, true)).toEqual({
    type: 'final',
    messageId: 2,
    text: 'Ordinary',
  });
  expect(
    overviewProfileReply({ ...input, dismissedOverviewPlainFinalId: 2 }, true),
  ).toBeUndefined();
  expect(
    overviewProfileReply(
      { ...input, messages: [{ ...final, restoredHistory: true }] },
      true,
    ),
  ).toBeUndefined();
  expect(overviewProfileReply(input, false)).toBeUndefined();
});

test('analysis acknowledgement respects presentation and protected pending text', () => {
  const pending = { ...pendingMessage, initialResponse: undefined };
  const running = { ...live, pendingMessage: pending };
  expect(overviewProfileReply(live, true, 'health-summary')?.text).toBe(
    initialResponse.text,
  );
  expect(overviewProfileReply(running, false, 'possibilities')).toBeUndefined();
  expect(
    overviewProfileReply(
      { ...running, pendingMessage: { ...pending, withholdHealthBody: true } },
      true,
      'health-summary',
    ),
  ).toBeUndefined();
  expect(
    overviewProfileReply({ ...running, busy: false }, true, 'possibilities'),
  ).toBeUndefined();
});
