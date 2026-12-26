/** Fixed synthetic Conversation turns. A scenario is only what a person types
 * and the earlier turns of the same conversation: every instruction, tool,
 * schema and prompt sent to the model is built by the app. */
export interface AppleTurnScenario {
  readonly id: string;
  readonly title: string;
  /** The composer text of the measured turn. */
  readonly question: string;
  /** Earlier turns of the same conversation, oldest first. */
  readonly history: readonly {
    readonly role: 'user' | 'assistant';
    readonly content: string;
  }[];
  /** Turn number in one live conversation. Turn 1 starts it; each later turn
   * follows the saved question and the model's own answer of the turn before. */
  readonly liveTurn?: number;
}

const allowedKeys = ['id', 'title', 'question', 'history', 'liveTurn'];

/** Rejects anything that could carry a hand-written prompt into the host. */
export function defineAppleTurnScenario(
  value: Record<string, unknown>,
): AppleTurnScenario {
  const extra = Object.keys(value).filter(key => !allowedKeys.includes(key));
  if (extra.length)
    throw new TypeError(
      `Scenario fields ${extra.join(', ')} are not allowed: requests come from the app.`,
    );
  const { id, title, question, history } = value;
  if (
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof question !== 'string' ||
    !question.trim() ||
    !Array.isArray(history)
  )
    throw new TypeError(
      'A scenario needs an id, a title, a question and history.',
    );
  for (const turn of history as unknown[]) {
    const entry = turn as Record<string, unknown>;
    if (
      !entry ||
      Object.keys(entry).sort().join() !== 'content,role' ||
      (entry.role !== 'user' && entry.role !== 'assistant') ||
      typeof entry.content !== 'string'
    )
      throw new TypeError('History turns carry only a role and its text.');
  }
  return value as unknown as AppleTurnScenario;
}

/** Invented exchanges about the synthetic sleep and activity records. */
const sleepConversation = [
  [
    '요즘 잠을 잘 못 자는 것 같아요.',
    '기록을 보면 최근 며칠은 잠든 시간이 조금 늦어졌어요. 언제부터 그렇게 느끼셨나요?',
  ],
  [
    '지난주부터 그런 것 같아요.',
    '지난주부터라면 그 무렵의 생활 변화가 있었는지 함께 떠올려 보면 좋겠어요.',
  ],
  [
    '일이 좀 바빠졌어요.',
    '바쁜 시기에는 잠드는 시간이 밀리기 쉬워요. 낮 활동량도 함께 살펴볼까요?',
  ],
  [
    '네, 걸음 수도 궁금해요.',
    '최근 걸음 수는 평소와 비슷한 편이었어요. 저녁 시간대 활동이 조금 줄었어요.',
  ],
  [
    '저녁에 산책을 해 볼까요?',
    '가벼운 저녁 산책은 도움이 될 수 있어요. 무리하지 않는 선에서 시작해 보세요.',
  ],
] as const;

function conversationHistory(exchanges: number) {
  return Array.from({ length: exchanges }, (_, index) => {
    const [user, assistant] =
      sleepConversation[index % sleepConversation.length]!;
    return [
      { role: 'user' as const, content: user },
      { role: 'assistant' as const, content: assistant },
    ];
  }).flat();
}

/** One conversation in order. Turn 4 reads records; the others need no lookup. */
const liveConversation = [
  '안녕하세요. 오늘부터 여기서 이야기해 보려고요.',
  '요즘은 저녁에 책을 읽으면서 쉬고 있어요.',
  '그 시간이 참 좋더라고요.',
  '지난 2주 동안 수면 시간이 어땠는지 알려 주세요.',
  '알려 줘서 고마워요. 도움이 됐어요.',
  '오늘도 이야기 나눠 줘서 고마워요. 좋은 저녁 보내세요.',
];

const followUp = '그럼 지난 2주 동안 수면 시간은 어땠어요?';

export const APPLE_TURN_SCENARIOS: readonly AppleTurnScenario[] = [
  {
    id: 'ordinary',
    title:
      'Ordinary turn, no lookup (template choice, first reply, review, answer)',
    question: '고마워요. 오늘 하루도 힘내 볼게요.',
    history: [],
  },
  {
    id: 'health-lookup',
    title: 'One health-context lookup',
    question: '지난 2주 동안 수면 시간이 어땠는지 알려 주세요.',
    history: [],
  },
  {
    id: 'answer-before-evidence',
    title: 'Model may answer first without evidence',
    question: '요즘 자주 피곤한데 이유가 뭘까요?',
    history: [],
  },
  {
    id: 'follow-up-2',
    title: 'Follow-up, turn 2 of one conversation',
    question: followUp,
    history: conversationHistory(1),
  },
  {
    id: 'follow-up-6',
    title: 'Follow-up, turn 6 of one conversation',
    question: followUp,
    history: conversationHistory(5),
  },
  {
    id: 'long-conversation',
    title: 'Follow-up after 40 exchanges, which need a summary to fit',
    question: followUp,
    history: conversationHistory(40),
  },
  ...liveConversation.map((question, index) => ({
    id: `live-${index + 1}`,
    title: `Live conversation, turn ${index + 1} of ${liveConversation.length}`,
    question,
    history: [],
    liveTurn: index + 1,
  })),
].map(scenario => defineAppleTurnScenario(scenario));
