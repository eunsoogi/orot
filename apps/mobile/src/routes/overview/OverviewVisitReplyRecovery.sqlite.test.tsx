import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { AppState } from 'react-native';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../conversationTools/appDataReads';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import {
  pressCreateVisitQuestions,
  type VisitRecordState,
} from './testSupport/overviewVisitReplyScene';
import {
  visitModelKinds,
  type SyntheticVisitReply,
} from './testSupport/syntheticVisitReplies';

jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

const unverified =
  '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.';
const unread =
  '건강 기록을 읽지 못해 진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
const noTopic = '이번 기록에서 진료 때 물어볼 만한 질문을 찾지 못했어요.';

const priorState = AppState.currentState;
beforeAll(installFingerprint);
beforeEach(() => {
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const answer = (value: object, evidenceIds: readonly string[] = []) => ({
  text: JSON.stringify({ type: 'result', value, citations: evidenceIds }),
});
const questions = (evidenceId = 'evidence-1', rationale?: string) =>
  answer(
    {
      status: 'suggestions',
      questions: [
        {
          kind: 'confirmed_fact',
          questionText:
            '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
          rationale: rationale ?? '최근 수면 기록을 의료진과 확인할 수 있어요.',
          priority: 'routine',
          evidenceIds: [evidenceId],
        },
      ],
    },
    [evidenceId],
  );
const clarify = (message: string) =>
  answer({ status: 'needs_clarification', message });
const goal = clarify('진료에서 무엇을 가장 확인하고 싶으세요?');
const health = (args: object = {}) => ({
  name: appDataReads.health,
  args: { topics: ['sleep'], detail: 'summary', ...args },
});
const search = { name: appDataReads.personal, args: { query: '수면' } };
const read: SyntheticVisitReply = { calls: [health()] };
const window = {
  fromInclusive: '2026-09-31T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
const impossibleDate = { calls: [health({ window })] };
const correctedDate = {
  calls: [
    health({ window: { ...window, fromInclusive: '2026-10-01T00:00:00Z' } }),
  ],
};

const recovered: readonly [
  string,
  VisitRecordState,
  readonly SyntheticVisitReply[],
][] = [
  [
    'two reads in the first reply',
    'complete',
    [{ calls: [health(), search] }, questions()],
  ],
  [
    'two reads in the first reply over a record gap',
    'gap',
    [{ calls: [health(), search] }, questions()],
  ],
  [
    'two reads in a later reply',
    'gap',
    [read, { calls: [search, health()] }, questions()],
  ],
  [
    'an invalid read beside a valid read',
    'gap',
    [{ calls: [health({ window }), health()] }, questions()],
  ],
  ['a goal question over a record gap', 'gap', [read, goal, questions()]],
  ['a goal question over full records', 'complete', [read, goal, questions()]],
  [
    'a read with an impossible date',
    'gap',
    [impossibleDate, correctedDate, questions()],
  ],
  [
    'a read with an unknown topic',
    'gap',
    [{ calls: [health({ topics: ['everything'] })] }, read, questions()],
  ],
  [
    'an evidence ID outside the records',
    'complete',
    [read, questions('evidence-99'), questions()],
  ],
  // Each reply fails for a new reason, so each earns its own correction.
  [
    'an unknown evidence ID and then a goal question over a record gap',
    'gap',
    [read, questions('evidence-99'), goal, questions()],
  ],
  [
    'a second refused read after a completed one',
    'gap',
    [
      impossibleDate,
      correctedDate,
      { calls: [health({ topics: ['everything'] })] },
      read,
      questions(),
    ],
  ],
];

describe.each(visitModelKinds)('%s', model => {
  test.each(recovered)('creates questions after %s', async (_, records, r) => {
    const result = await pressCreateVisitQuestions({
      model,
      records,
      replies: r,
    });
    expect(result.outcome).toMatchObject({ status: 'answer' });
    expect(result.card).not.toContain(unverified);
  });

  test.each([
    ['a repeated goal question', 'gap', [read, goal]],
    [
      'a repeated unknown evidence ID',
      'complete',
      [read, questions('evidence-99')],
    ],
    [
      'a repeated date outside the records',
      'complete',
      [
        read,
        questions('evidence-1', '2025년 1월 3일 수면 기록을 확인할 수 있어요.'),
      ],
    ],
  ] as const)(
    'keeps %s hidden after one correction and leaves saved questions alone',
    async (_, records, replies) => {
      const result = await pressCreateVisitQuestions({
        model,
        records,
        replies,
        savedQuestion: true,
      });
      expect(result.outcome).toEqual({
        status: 'failure',
        kind: 'validation_failed',
      });
      expect(result.card).toContain(unverified);
      expect(result.savedCount).toBe(1);
      // One read where offered, the answer and its single correction.
      expect(result.wires.length).toBeLessThanOrEqual(3);
    },
  );

  test('does not run a corrected read that widens the first request', async () => {
    const result = await pressCreateVisitQuestions({
      model,
      records: 'gap',
      replies: [
        impossibleDate,
        { calls: [health({ topics: ['sleep', 'medications'] })] },
        questions(),
      ],
    });
    expect(result.outcome).toEqual({
      status: 'failure',
      kind: 'validation_failed',
    });
    expect(result.denials).toContain('visit_native_tool_arguments_rejected');
    expect(result.wires).toHaveLength(2);
  });

  test('names why a tool request was refused', async () => {
    const result = await pressCreateVisitQuestions({
      model,
      records: 'gap',
      replies: [{ calls: [{ name: 'made_up_tool', args: {} }] }],
    });
    expect(result.outcome.status).toBe('failure');
    // This adapter rejects an unoffered name before the shared runtime.
    if (model !== 'openai-api-responses')
      expect(result.denials).toEqual(['visit_native_tool_not_available']);
    expect(result.card).toContain(unverified);
  });

  test('says that no supported topic was found', async () => {
    const result = await pressCreateVisitQuestions({
      model,
      replies: [read, clarify('no_supported_overview_visit_topic')],
    });
    expect(result.outcome).toEqual({
      status: 'insufficient',
      visitNoSupportedTopic: true,
    });
    expect(result.card).toContain(noTopic);
  });

  test('says that the records could not be read', async () => {
    const result = await pressCreateVisitQuestions({
      model,
      records: 'unreadable',
      replies: [read, goal],
    });
    expect(result.outcome).toEqual({
      status: 'failure',
      kind: 'retrieval_failed',
    });
    expect(result.card).toContain(unread);
  });

  test('continues when every reply asks for two reads', async () => {
    const pair = (days: number) => ({
      calls: [health({ days }), health({ days: days + 1 })],
    });
    const result = await pressCreateVisitQuestions({
      model,
      records: 'gap',
      replies: [
        { calls: [health(), search] },
        { calls: [search, health()] },
        { calls: [{ ...search, args: { query: '불면' } }, pair(7).calls[0]!] },
        questions(),
      ],
    });
    expect(result.outcome).toMatchObject({ status: 'answer' });
  });
});
