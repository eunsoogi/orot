import { answerMemorySelection } from '../../aiFeatures/integration/conversationAnswerMemoryAdmission';
import { archivedConversationAnswerTarget } from '../archivedConversationAnswerTarget';
import type { DisplayMessage } from '../ConversationMessage';
import { retainedHistoryTurns } from '../conversationHistoryPayload';
import type { ConversationSession } from '../conversationSessionTypes';

const question: DisplayMessage = {
  id: 1,
  role: 'user',
  content: 'Fixture original question',
};
const original: DisplayMessage = {
  id: 2,
  role: 'assistant',
  content: 'Fixture completed answer',
  retainedTurnId: 'exact-local-answer',
};
const request: DisplayMessage = {
  id: 9,
  role: 'user',
  content: 'Then remember that.',
};

function select(messages: readonly DisplayMessage[]) {
  const session = { messages } as ConversationSession;
  const retainedHistory = retainedHistoryTurns(messages, request.content);
  const archivedAnswerMemoryTarget = archivedConversationAnswerTarget({
    session,
    find: () => session,
    lease: () => undefined,
    current: () => true,
    currentUserId: request.id,
    priorRetainedAnswerId: retainedHistory.at(-1)?.id,
  });
  return answerMemorySelection({
    observer: { archivedAnswerMemoryTarget, retainedHistory },
    admittedAnswerIds: new Set([original.retainedTurnId!]),
  });
}

test.each([false, true])(
  'only the current user request is excluded from visible target selection: %s',
  appended => {
    const exact = select([question, original, ...(appended ? [request] : [])]);
    expect(exact.target?.id).toBe(original.retainedTurnId);
    expect(exact.eligible).toBe(true);
  },
);

const secondary = { id: 3, role: 'user', content: 'Another question' } as const;
const unresolved = {
  id: 4,
  role: 'assistant',
  content: 'Newer display row',
} as const;

test.each([
  { label: 'unretained reply', latest: [secondary, unresolved] },
  {
    label: 'failed current topic',
    latest: [{ ...secondary, failed: true }],
  },
  {
    label: 'partial or streaming reply',
    latest: [secondary, { ...unresolved, incomplete: true, streaming: true }],
  },
  {
    label: 'unavailable source',
    latest: [{ ...unresolved, historyUnavailable: true }],
  },
  {
    label: 'clarification',
    latest: [{ ...unresolved, localClarification: true }],
  },
  {
    label: 'newer retained identity not admitted',
    target: 'other-id',
    latest: [secondary, { ...unresolved, retainedTurnId: 'other-id' }],
  },
  {
    label: 'retained ID no longer associated with its preceding question',
    latest: [{ ...unresolved, retainedTurnId: 'other-id' }],
  },
  {
    label: 'different interrupted topic without unsavedAnswerMemory',
    latest: [
      secondary,
      { ...unresolved, incomplete: true, interruptionReason: 'protected-data' },
    ],
  },
] as { label: string; latest: readonly DisplayMessage[]; target?: string }[])(
  'does not fall back to an older durable answer after $label',
  ({ latest, target }) => {
    const selected = select([question, original, ...latest, request]);
    expect(selected.eligible).toBeFalsy();
    if (target) expect(selected.target?.id).toBe(target);
    else expect(selected.target).toBeNull();
  },
);

const failedSaveRequest: DisplayMessage = {
  id: 5,
  role: 'user',
  content: 'Then remember that.',
  failed: true,
};
const failedSaveNotice: DisplayMessage = {
  id: 6,
  role: 'assistant',
  content: 'Not saved notice',
  retainedTurnId: 'failed-save-turn',
  unsavedAnswerMemory: true,
};
const interruptedSaveBubble: DisplayMessage = {
  id: 6,
  role: 'assistant',
  content: '',
  incomplete: true,
  interruptionReason: 'protected-data',
  unsavedAnswerMemory: true,
};

test.each([
  {
    label: 'completed failure notice with user row',
    tail: [failedSaveRequest, failedSaveNotice],
  },
  {
    label: 'completed failure notice without user row',
    tail: [failedSaveNotice],
  },
  {
    label: 'interrupted save bubble with user row',
    tail: [failedSaveRequest, interruptedSaveBubble],
  },
  {
    label: 'interrupted save bubble without user row',
    tail: [interruptedSaveBubble],
  },
])('preserves the original answer across trailing $label', ({ tail }) => {
  const selected = select([question, original, ...tail, request]);
  expect(selected.target?.id).toBe(original.retainedTurnId);
  expect(selected.eligible).toBe(true);
});

test('selects only a real new answer that follows an unsaved save notice', () => {
  const newer: DisplayMessage = {
    id: 8,
    role: 'assistant',
    content: 'New completed answer',
    retainedTurnId: 'newer-answer',
  };
  const session = {
    messages: [
      question,
      original,
      failedSaveRequest,
      failedSaveNotice,
      secondary,
      newer,
      request,
    ],
  } as unknown as ConversationSession;
  const retainedHistory = retainedHistoryTurns(
    session.messages,
    request.content,
  );
  const archivedAnswerMemoryTarget = archivedConversationAnswerTarget({
    session,
    find: () => session,
    lease: () => undefined,
    current: () => true,
    currentUserId: request.id,
    priorRetainedAnswerId: retainedHistory.at(-1)?.id,
  });
  const selected = answerMemorySelection({
    observer: { archivedAnswerMemoryTarget, retainedHistory },
    admittedAnswerIds: new Set([
      original.retainedTurnId!,
      newer.retainedTurnId!,
    ]),
  });
  expect(selected.target?.id).toBe(newer.retainedTurnId);
  expect(selected.eligible).toBe(true);
});

test.each(['answer', 'interrupted'] as const)(
  'skips archived trailing unsavedAnswerMemory %s rows when resolving target',
  kind => {
    const savedHistoryDisplay = [
      {
        questionId: -1,
        answerId: -2,
        row: {
          kind: 'answer' as const,
          id: 'archived-original',
          createdAt: '2026-11-25T00:00:00.000Z',
          question: 'Original?',
          answer: 'Original body',
        },
      },
      {
        questionId: -3,
        answerId: -4,
        row:
          kind === 'answer'
            ? {
                kind: 'answer' as const,
                id: 'archived-failed',
                createdAt: '2026-11-25T00:00:01.000Z',
                question: 'Save it',
                answer: 'Not saved',
                unsavedAnswerMemory: true as const,
              }
            : {
                kind: 'interrupted' as const,
                id: 'archived-failed',
                createdAt: '2026-11-25T00:00:01.000Z',
                question: 'Save it',
                interruptionReason: 'protected-data' as const,
                unsavedAnswerMemory: true as const,
              },
      },
    ];
    const session = {
      messages: [request],
      savedHistoryDisplay,
    } as unknown as ConversationSession;
    const target = archivedConversationAnswerTarget({
      session,
      find: () => session,
      lease: () => ({ id: 's1', version: 0 }),
      current: () => true,
      currentUserId: request.id,
    });
    expect(target?.id).toBe('archived-original');
    expect(target?.matches('Original body')).toBe(true);
    expect(target?.current()).toBe(true);
  },
);
