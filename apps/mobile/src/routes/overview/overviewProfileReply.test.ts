import { overviewProfileReply } from './overviewProfileReply';
import { overviewVisitFailureFingerprint } from '../../ragConversation/conversationVisitQuestions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { appointment } from '../../agent/visitQuestions/testSupport/evidenceServiceFixtures';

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

test('scopes visit failures away from subsequent ordinary replies and edited or switched visits', () => {
  const fingerprint = overviewVisitFailureFingerprint(appointment);
  const activeVisit = {
    appointmentId: appointment.id,
    appointmentFingerprint: fingerprint,
  };
  const visitFailure = {
    appointmentId: appointment.id,
    appointmentFingerprint: fingerprint,
    latestMessageId: 1,
    text: 'Visit failure copy',
  };
  const failedVisit = {
    ...live,
    busy: false,
    pendingMessage: null,
    error: 'Underlying visit error',
    errorKind: 'generation' as const,
    errorIntent: 'visit-questions' as const,
    messages: [
      {
        id: 1,
        role: 'assistant' as const,
        content: '',
        activity: 'Interrupted copy',
        incomplete: true,
        interruptionReason: 'provider-failed' as const,
      },
    ],
    overviewVisitFailure: visitFailure,
  };
  const ordinary = {
    id: 2,
    role: 'assistant' as const,
    content: 'Ordinary answer',
    overviewPlainFinal: true as const,
  };

  expect(
    overviewProfileReply(failedVisit, true, undefined, undefined, activeVisit),
  ).toEqual({ type: 'error', text: 'Visit failure copy' });

  for (const bubbleDismissed of [undefined, true as const]) {
    expect(
      overviewProfileReply(
        {
          ...failedVisit,
          error: '',
          messages: [...failedVisit.messages, ordinary],
          overviewVisitFailure: { ...visitFailure, bubbleDismissed },
        },
        true,
        undefined,
        undefined,
        activeVisit,
      ),
    ).toEqual({ type: 'final', messageId: 2, text: 'Ordinary answer' });
  }

  expect(
    overviewProfileReply(failedVisit, true, undefined, undefined, {
      appointmentId: appointment.id,
      appointmentFingerprint: overviewVisitFailureFingerprint({
        ...appointment,
        reason: 'Edited visit reason',
      }),
    }),
  ).toBeUndefined();

  expect(
    overviewProfileReply(failedVisit, true, undefined, undefined, {
      appointmentId: 'other-appointment',
      appointmentFingerprint: 'other-fingerprint',
    }),
  ).toBeUndefined();

  expect(
    overviewProfileReply(
      {
        ...failedVisit,
        error: '',
        overviewVisitFailure: undefined,
        dismissedOverviewInterruptionId: 1,
      },
      true,
    ),
  ).toBeUndefined();
});
