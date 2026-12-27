import { conversationSavedHistoryDisplayOption } from '../conversationSavedHistoryDisplayOption';
import { isRestoredRichText } from '../../../ragConversation/archivedConversationRichTextLayout';

// Only the layout's protection decides here; its content is not rendered.
jest.mock(
  '../../../ragConversation/archivedConversationRichTextLayout',
  () => ({
    ...jest.requireActual(
      '../../../ragConversation/archivedConversationRichTextLayout',
    ),
    isRestoredRichText: jest.fn(),
  }),
);

const item = {
  id: 'answer',
  createdAt: '2026-11-01T00:00:00.000Z',
  kind: 'turn',
  version: 0,
};

/** Open one saved answer and list which timeline reads waited for writes. */
async function timelineReads(options: {
  protectedLayout: boolean;
  revisionCurrent: boolean;
}) {
  jest.mocked(isRestoredRichText).mockReturnValue(options.protectedLayout);
  const waited: boolean[] = [];
  const storage = {
    listTimeline: async (...args: unknown[]) => {
      waited.push(args[5] === true);
      if (args[5] === true) throw new Error('read behind the writes');
      return { items: [item], nextCursor: null };
    },
    captureRichTextDisplayRevision: () => ({
      current: () => options.revisionCurrent,
      watch: () => undefined,
    }),
    readSessionPresentationMany: async () => [
      {
        ...item,
        sessionId: 'session',
        status: 'complete',
        question: 'Synthetic question',
        answer: 'Synthetic answer',
        archivedA2UIPresentation: {
          id: 'root',
          component: 'Text',
          text: 'saved',
        },
      },
    ],
  };
  const error = await conversationSavedHistoryDisplayOption(
    async () => storage as never,
  )('session', 0, new AbortController().signal).then(
    () => undefined,
    (failure: Error) => failure.message,
  );
  return { waited, error };
}

test('only a protected rich layout without a current revision waits for running writes', async () => {
  expect(
    await timelineReads({ protectedLayout: true, revisionCurrent: false }),
  ).toEqual({ waited: [false, false, true], error: 'read behind the writes' });
  for (const other of [
    { protectedLayout: true, revisionCurrent: true },
    { protectedLayout: false, revisionCurrent: false },
  ])
    expect((await timelineReads(other)).waited).toEqual([false, false]);
});
