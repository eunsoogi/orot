import { verifiedStatementFacts } from '../statementFacts';
import {
  textToKeep,
  type ProposedConversationChange,
} from '../conversationChangeText';

const offer = (from: string, text: string): ProposedConversationChange => ({
  item: 'memory',
  action: 'save',
  from,
  text,
});

test.each([
  [
    '저는 빈혈이 있고요, 철분제를 먹어요.',
    '저는 빈혈이 있고요',
    '빈혈이 있어요.',
    '철분제를 먹어요',
    '철분제를 먹어요.',
  ],
  [
    '저는 역류성 식도염이 있는데 판토프라졸을 복용하고 있어요.',
    '역류성 식도염이 있는데',
    '역류성 식도염이 있어요.',
    '판토프라졸을 복용하고 있어요',
    '판토프라졸을 복용하고 있어요.',
  ],
  [
    '저 편두통 있고 밤마다 멜라토닌 2mg을 먹어요.',
    '편두통 있고',
    '편두통이 있어요.',
    '밤마다 멜라토닌 2mg을 먹어요',
    '밤마다 멜라토닌 2mg을 먹어요.',
  ],
  [
    '기립성 저혈압이 있어서 압박 양말을 신어요.',
    '기립성 저혈압이 있어서',
    '기립성 저혈압이 있어요.',
    '압박 양말을 신어요',
    '압박 양말을 신어요.',
  ],
  [
    '만성 비염이랑 척추측만증이 있어요.',
    '만성 비염이랑',
    '만성 비염이 있어요.',
    '척추측만증이 있어요',
    '척추측만증이 있어요.',
  ],
  [
    '부정맥이 있으며 철분제를 복용합니다.',
    '부정맥이 있으며',
    '부정맥이 있어요.',
    '철분제를 복용합니다',
    '철분제를 복용해요.',
  ],
])(
  'accepts every word of %s in order, and refuses missing or reversed parts',
  (said, first, one, second, two) => {
    const proposals = [offer(first, one), offer(second, two)];
    expect([
      ...verifiedStatementFacts(said, proposals, false).values(),
    ]).toEqual([one, two]);
    expect(
      verifiedStatementFacts(said, proposals.slice(0, 1), false).size,
    ).toBe(0);
    expect(
      verifiedStatementFacts(said, [...proposals].reverse(), false).size,
    ).toBe(0);
  },
);

test.each([
  [
    '아토피는 없고 천식은 있어요.',
    '아토피는 없고',
    '아토피가 있어요.',
    '천식은 있어요',
    '천식은 없어요.',
  ],
  [
    '빈혈이 있고 철분제 12mg을 먹어요.',
    '빈혈이 있고',
    '빈혈이 있어요.',
    '철분제 12mg을 먹어요',
    '철분제 12g을 먹어요.',
  ],
  [
    '류마티스가 있으면 약을 먹어요.',
    '류마티스가 있으면',
    '류마티스가 있어요.',
    '약을 먹어요',
    '약을 먹어요.',
  ],
  [
    '작년에 실신했고 신경과를 다녔어요.',
    '작년에 실신했고',
    '실신했어요.',
    '신경과를 다녔어요',
    '신경과를 다녔어요.',
  ],
  [
    '수면무호흡이 있고 이갈이가 있는 것 같아요.',
    '수면무호흡이 있고',
    '수면무호흡이 있어요.',
    '이갈이가 있는 것 같아요',
    '이갈이가 있어요.',
  ],
])(
  'keeps the original when a proposal changes the scope or words of %s',
  (said, first, one, second, two) => {
    const proposals = [offer(first, one), offer(second, two)];
    expect(verifiedStatementFacts(said, proposals, false).size).toBe(0);
    for (const proposal of proposals)
      expect(textToKeep(proposal, said)).toBe(said);
  },
);

test.each([
  ['I take aspirin on weekends.', 'I take aspirin.'],
  ['누나가 동생을 데리러 가요.', '누나를 동생이 데리러 가요.'],
  ['전 상사가 수술을 받았어요.', '상사가 수술을 받았어요.'],
  ['네 캡슐 복용해요.', '캡슐 복용해요.'],
])(
  'keeps every word of %s even if a model dropped or moved one',
  (said, written) => {
    expect(textToKeep(offer(said, written), said, '', true)).toBe(said);
  },
);

test.each([
  '조카사위가 다쳤어요.',
  '담당 물리치료사가 넘어졌어요.',
  '수현이가 입원했어요.',
  '수현이 어제 입원했어요.',
])(
  'a later fact keeps the subject of %s even if it is not a known person word',
  preceding => {
    const symptom = '복숭아 알레르기가 있어요.';
    const said = `${preceding} ${symptom} 기억해 줘.`;
    expect(textToKeep(offer(symptom, symptom), said, '', true)).toBe(
      `${preceding} ${symptom}`,
    );
  },
);

test.each([
  '손 저려서 떨리나요?',
  '혹시 가슴이 답답한가요.',
  '배가 차가운지 모르겠어요?',
])('an explicit save still refuses a question: %s', question => {
  expect(
    textToKeep(offer(question, question), `${question} 기억해 줘.`, '', true),
  ).toBeUndefined();
});

test('a statement with the verb 나다 can be kept without a space', () => {
  const said = '찬바람을 맞으면 콧물나요.';
  expect(textToKeep(offer(said, said), said)).toBe(said);
  expect(
    textToKeep(
      offer('아침마다 콧물나요', '아침마다 콧물나요'),
      '아침마다 콧물나요 기억해 줘.',
      '',
      true,
    ),
  ).toBe('아침마다 콧물나요');
});

test('a removable additive ending in the proposal does not rewrite the original noun', () => {
  const said = '부정맥이 있고 기립성 저혈압도 있어요.';
  const proposals = [
    offer('부정맥이 있고', '부정맥이 있어요.'),
    offer('기립성 저혈압도 있어요', '기립성 저혈압이 있어요.'),
  ];
  expect([...verifiedStatementFacts(said, proposals, false).values()]).toEqual([
    '부정맥이 있어요.',
    '기립성 저혈압도 있어요.',
  ]);
});
