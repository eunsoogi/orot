import '../../../test-support/mocks/localStorage';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import {
  earlierStatement,
  leaveAtDecision,
} from '../testSupport/unsavableWaitConversation';

const preference = 'For future replies, I prefer concise answers.';
const history = '작년에 수술을 받은 것 같아요.';
const project = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const saveHistory = (userMessage: string) => ({
  name: ids.statedMemory,
  arguments: { userMessage },
});

/** Every route of the app to a decision that no saved copy could continue. */
const waits = [
  {
    name: 'the request to the model after a nominated memory',
    question: preference,
    calls: [{ name: ids.ordinaryMemory, arguments: { statement: preference } }],
    leaveAt: 'model',
    saves: 0,
    result: { notes: [preference], answers: 0 },
  },
  {
    name: 'a second health history save after the first one was stored',
    question: history,
    calls: [saveHistory(history), saveHistory(earlierStatement)],
    leaveAt: { save: 2 },
    saves: 1,
    result: { notes: [history, earlierStatement], answers: 0 },
  },
  {
    name: 'the confirmation to remember the current statement',
    question: `${project} 이 내용을 기억해 줘.`,
    calls: [{ name: ids.currentStatement, arguments: { statement: project } }],
    leaveAt: { save: 1 },
    saves: 0,
    result: { notes: [project], answers: 0 },
  },
  {
    name: 'the confirmation to remember an earlier statement',
    question: '아까 말한 무릎 이야기를 기억해 줘.',
    calls: [
      {
        name: ids.priorStatement,
        arguments: { userMessage: earlierStatement },
      },
    ],
    leaveAt: { save: 1 },
    saves: 0,
    result: { notes: [earlierStatement], answers: 0 },
  },
  {
    name: 'the confirmation to save the previous answer',
    question: '방금 답변을 저장해 줘.',
    calls: [
      { name: ids.answer, arguments: { target: 'previous_completed_answer' } },
    ],
    leaveAt: { save: 1 },
    saves: 0,
    result: { notes: [], answers: 1 },
  },
] as const;

describe.each([
  { place: 'on-device', remoteProcessing: false },
  { place: 'cloud', remoteProcessing: true },
])('leaving the app ($place model)', ({ remoteProcessing }) => {
  type Wait = (typeof waits)[number];
  /** The run is stopped at the end, so a failed check cannot leave it open. */
  const leaving = async (
    { question, calls, leaveAt }: Wait,
    check: (f: Awaited<ReturnType<typeof leaveAtDecision>>) => Promise<void>,
  ) => {
    const f = await leaveAtDecision({
      remoteProcessing,
      question,
      calls,
      leaveAt,
    });
    try {
      await check(f);
    } finally {
      f.stop();
      await f.pending;
      f.close();
    }
  };

  test.each(waits)('$name stays open and is asked once', wait =>
    leaving(wait, async f => {
      const left = await f.progress();
      expect(left).toMatchObject({ busy: true, saves: wait.saves });
      expect(left.error).toBeFalsy();
      expect(left.checkpoints).toBeLessThan(12);
      expect(f.app.heldLeases()).toBe(0);
      f.app.lock();
      expect(await f.progress()).toEqual(left);
      if (left.asked) {
        // Coming back alone decides nothing, and leaving again changes nothing.
        f.app.comeBack();
        expect(await f.progress()).toEqual(left);
        expect(f.app.heldLeases()).toBe(1);
        f.app.leave();
        f.app.lock();
        expect(await f.progress()).toEqual(left);
        expect(f.app.heldLeases()).toBe(0);
      }
      f.app.comeBack();
      f.decide();
      await f.pending;
      const answered = await f.progress();
      expect(answered).toMatchObject({ busy: false, asked: left.asked });
      expect(answered.error).toBeFalsy();
      expect(answered.shown.slice(0, left.shown.length)).toEqual(left.shown);
      expect(answered.shown.length).toBeGreaterThan(left.shown.length);
      expect({
        notes: (await f.savedNotes()).sort(),
        answers: await f.savedAnswers(),
      }).toEqual({ ...wait.result, notes: [...wait.result.notes].sort() });
    }),
  );

  test('an unknown lock state does not keep the confirmation waiting', () =>
    leaving(waits[2], async f => {
      expect(f.app.heldLeases()).toBe(0);
      f.app.answerProtection('unknown');
      f.app.open();
      await f.progress();
      expect(f.app.heldLeases()).toBe(1);
      f.app.answerProtection();
      f.decide();
      await f.pending;
      expect(await f.savedNotes()).toEqual([project]);
    }));

  test.each(waits)('$name is an interrupted request after a restart', wait =>
    leaving(wait, async f => {
      const left = await f.progress();
      expect(await f.restart()).toEqual({
        status: 'interrupted',
        reason: 'process-interrupted',
      });
      expect(await f.progress()).toEqual(left);
    }),
  );
});
