import {
  conversationChangeFixture,
  save,
} from '../testSupport/conversationChangeFixture';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

/** What is kept when a model points at `from` and writes `text`. */
const kept = async (message: string, from: string, text: string) => {
  await f.say(message, [save(text, from)]);
  return f.memories();
};

// The model points at a part that leaves out what it gets wrong, or at all of it.
test.each([
  ['a negation', '당뇨는 없어요.', '당뇨', '당뇨가 있어요.'],
  [
    'a negation beside another fact',
    '저는 고혈압은 있는데 당뇨는 없어요.',
    '당뇨',
    '당뇨가 있어요.',
  ],
  ['a doubt', '저는 천식인 것 같아요.', '천식', '천식이 있어요.'],
  ['a possibility', '제가 당뇨일 수도 있어요.', '당뇨일', '당뇨가 있어요.'],
  ['a guess', '어쩌면 당뇨예요.', '당뇨예요', '당뇨예요.'],
  ['a worry', '당뇨일까 봐 걱정돼요.', '당뇨', '당뇨가 있어요.'],
  ['hearsay', '엄마가 저보고 당뇨래요.', '당뇨', '당뇨예요.'],
  ['a dose', '저는 혈압약 5mg을 먹어요.', '혈압약', '혈압약을 먹어요.'],
  ['a unit', '저는 혈압약 5mg을 먹어요.', '혈압약 5mg', '혈압약 5g을 먹어요.'],
  ['a count', '혈압약을 하루 두 번 먹어요.', '혈압약', '혈압약을 먹어요.'],
  [
    'the order of a date',
    '3월 5일에 수술했어요.',
    '3월 5일에 수술했어요',
    '5월 3일에 수술했어요.',
  ],
  ['a year', '작년에 맹장 수술을 했어요.', '맹장', '맹장 수술을 했어요.'],
  [
    'an earlier year',
    '재작년에 맹장 수술을 했어요.',
    '재작년에 맹장 수술을 했어요',
    '작년에 맹장 수술을 했어요.',
  ],
  ['a weekday', '월요일마다 투석을 받아요.', '투석', '투석을 받아요.'],
  ['a near day', '모레 무릎 수술을 받아요.', '무릎', '무릎 수술을 받아요.'],
  ['the past', '저는 천식이 있었어요.', '천식', '천식이 있어요.'],
  ['an illness', '저는 대장염이 있어요.', '대장염', '대장암이 있어요.'],
  [
    'a medicine',
    '저는 메트포르민을 먹어요.',
    '메트포르민을 먹어요',
    '메트로니다졸을 먹어요.',
  ],
  ['a relative', '엄마가 당뇨가 있어요.', '당뇨가 있어요', '당뇨가 있어요.'],
  [
    'who does it',
    '엄마가 저를 돌봐요.',
    '엄마가 저를 돌봐요',
    '엄마를 제가 돌봐요.',
  ],
  ['an added word', '저는 두통이 있어요.', '두통', '심한 두통이 있어요.'],
  [
    'the reason',
    '땅콩을 먹고 두드러기가 나요.',
    '두드러기가 나요',
    '두드러기가 나요.',
  ],
])(
  'a sentence that loses or changes %s gives way to the own words',
  async (_, message, from, text) => {
    expect(await kept(message, from, text)).toEqual([message]);
  },
);

test('a sentence that leaves out the relative is kept with the one that names them', async () => {
  const message = '우리 엄마는 많이 아파요. 당뇨가 있어요.';
  expect(await kept(message, '당뇨가 있어요', '당뇨가 있어요.')).toEqual([
    message,
  ]);
});

test.each([
  ['친구가 당뇨가 있어요.', '친구가 당뇨가 있어요.'],
  ['친구가 당뇨가 있어요.', '당뇨가 있어요.'],
  ['제 친구는 천식이 있어요.', '천식이 있어요.'],
  ['직장 동료가 입원했어요. 당뇨가 있어요.', '당뇨가 있어요.'],
])('the story of somebody else is not kept: %s as %s', async (said, text) => {
  expect(await kept(said, text.replace(/\.$/u, ''), text)).toEqual([]);
  expect(await kept(said, said.replace(/\.$/u, ''), text)).toEqual([]);
});

test.each([
  ['저는 매일 아침 운동을 해요.', '매일 아침 운동을 합니다.'],
  ['사실 저는 땅콩 알레르기가 있어요.', '땅콩 알레르기 있음'],
  ['제가 혈압약 5 mg을 먹습니다.', '혈압약 5mg을 먹어요.'],
  ['저는 우유는 못 마셔요.', '우유를 못 마십니다.'],
  ['저는 당뇨 환자예요.', '당뇨 환자입니다.'],
  ['엄마는 당뇨가 있어요.', '엄마가 당뇨가 있어요.'],
  ['저는 대장염이 없습니다. 기억해 줘.', '대장염이 없어요.'],
])('a short sentence that says the same is used: %s', async (said, text) => {
  expect(await kept(said, said.split('.')[0]!, text)).toEqual([text]);
});

describe('several facts in one sentence', () => {
  const two = '저는 당뇨가 있고 아침마다 메트포르민 500mg을 먹어요.';
  test('each keeps its own words, also when the model writes them wrong', async () => {
    await f.say(two, [
      save('당뇨가 없어요.', '당뇨가 있고'),
      save('메트포르민 500g을 먹어요.', '메트포르민 500mg을 먹어요'),
    ]);
    expect(await f.memories()).toEqual([
      '당뇨가 있어요.',
      '아침마다 메트포르민 500mg을 먹어요.',
    ]);
  });

  test.each([
    '엄마는 당뇨가 있고 고혈압이 있어요.',
    '저는 당뇨가 있고 고혈압이 있는 것 같아요.',
    '작년에 당뇨가 있고 고혈압이 있었어요.',
    '저는 고혈압은 있는데 당뇨는 없어요.',
  ])('one that cannot be taken apart is kept once: %s', async message => {
    const { lines } = await f.say(message, [
      save('당뇨가 있어요.', '당뇨'),
      save('고혈압이 있어요.', '고혈압'),
    ]);
    expect(await f.memories()).toEqual([message]);
    expect(lines).toHaveLength(1);
  });
});
