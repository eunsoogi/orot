import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { leaveAtDecision } from '../testSupport/unsavableWaitConversation';

const preference = 'For future replies, I prefer concise answers.';
const history = '작년에 수술을 받은 것 같아요.';
const project = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const saveHistory = {
  name: ids.statedMemory,
  arguments: { userMessage: history },
};

/** Every route of the app to a decision whose state `resumeState` refuses. */
const waits = [
  {
    name: 'the request to the model after a nominated memory',
    question: preference,
    calls: [{ name: ids.ordinaryMemory, arguments: { statement: preference } }],
    leaveAt: 'model',
    checkpoints: 9,
    notes: [],
  },
  {
    name: 'a second health history save after the first one was stored',
    question: history,
    calls: [saveHistory, saveHistory],
    leaveAt: { save: 2 },
    checkpoints: 11,
    notes: [history],
  },
  {
    name: 'the confirmation to remember the current statement',
    question: `${project} 이 내용을 기억해 줘.`,
    calls: [{ name: ids.currentStatement, arguments: { statement: project } }],
    leaveAt: { save: 1 },
    checkpoints: 7,
    notes: [],
  },
  {
    name: 'the confirmation to save the previous answer',
    question: '방금 답변을 저장해 줘.',
    calls: [
      { name: ids.answer, arguments: { target: 'previous_completed_answer' } },
    ],
    leaveAt: { save: 1 },
    checkpoints: 7,
    notes: [],
  },
] as const;

describe.each([
  { place: 'on-device', remoteProcessing: false },
  { place: 'cloud', remoteProcessing: true },
])('leaving the app ($place model)', ({ remoteProcessing }) => {
  test.each(waits)(
    'never repeats $name',
    async ({ notes, checkpoints, name: _name, ...wait }) => {
      const f = await leaveAtDecision({ remoteProcessing, ...wait });
      try {
        await f.pending;
        expect({
          checkpoints: await f.checkpoints(),
          decisions: f.decisionsAfterLeaving(),
          requests: f.requestsAfterLeaving(),
          notes: await f.savedNotes(),
          answers: await f.savedAnswers(),
          message: f.session().error,
        }).toEqual({
          checkpoints,
          decisions: 0,
          requests: 0,
          notes,
          answers: [],
          message: expect.any(String),
        });
        // What the conversation already showed is still there, in the same order.
        expect(
          f
            .session()
            .messages.slice(0, f.shown.length)
            .map(message => message.content),
        ).toEqual(f.shown);
      } finally {
        f.close();
      }
    },
  );
});
