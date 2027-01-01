import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

const elsewhere = { sessionId: 'elsewhere' };
const tell = (...sentences: string[]) =>
  sentences.reduce<Promise<unknown>>(
    (before, own) => before.then(() => f.say(own, [save(own, own)])),
    Promise.resolve(),
  );
const row = ({ lines }: Awaited<ReturnType<Fixture['say']>>) =>
  lines.map(({ action, state, reason }) =>
    [action, state, reason].filter(Boolean).join(' '),
  );
const colitis = '저는 대장염이 있어요.';
const cancer = '저는 대장암이 있어요.';
const peanut = '저는 땅콩 알레르기가 있어요.';

test.each([
  [colitis, cancer],
  ['저는 메트포르민을 먹어요.', '저는 메트로니다졸을 먹어요.'],
  ['저는 유방염이 있었어요.', '저는 유방암이 있었어요.'],
  ['저는 혈압약 5mg을 먹어요.', '저는 혈압약 5g을 먹어요.'],
  ['저는 3월 5일에 수술했어요.', '저는 5월 3일에 수술했어요.'],
  ['엄마가 당뇨가 있어요.', '당뇨가 있어요.'],
])('%s and %s are two facts', async (first, second) => {
  await tell(first, second);
  expect(await f.memories()).toEqual([first, second].sort());
});

test('the same fact in other politeness is one', async () => {
  await tell('저는 당뇨가 있어요.', '당뇨 있습니다.', '사실 당뇨는 있어요.');
  expect(await f.memories()).toEqual(['저는 당뇨가 있어요.']);
});

test.each([
  ['another illness', cancer, '대장염 기억은 지워 줘.', '대장염'],
  ['another illness that it names', cancer, '대장염 기억은 지워 줘.', '대장암'],
  ['another allergy', peanut, '우유 알레르기 기억 지워 줘.', '알레르기'],
  ['another type', '저는 1형 당뇨가 있어요.', '2형 당뇨 기억 지워 줘.', '당뇨'],
  ['a relative', '저는 당뇨가 있어요.', '엄마 당뇨 기억 지워 줘.', '당뇨'],
  [
    'another dose',
    '저는 혈압약 5mg을 먹어요.',
    '혈압약 10mg 기억 지워 줘.',
    '혈압약',
  ],
  ['another thing altogether', colitis, '비염 기억 다 지워 줘.', '대장염'],
])(
  'a request about %s removes nothing, also when the item was just shown',
  async (_, own, message, target) => {
    await tell(own);
    for (const shown of [elsewhere, { read: [own] }]) {
      const said = await f.say(message, [forget(target)], shown);
      expect(row(said)).toEqual(['forget failed unclear']);
    }
    expect(await f.memories()).toEqual([own]);
  },
);

test('an unrelated fact that ended is saved without removing the shown item', async () => {
  await tell(colitis);
  const statement = '비염은 다 나았어요.';
  const said = await f.say(statement, [forget('대장염')], { read: [colitis] });
  expect(row(said)).toEqual(['save done']);
  expect(await f.memories()).toEqual([colitis, statement].sort());
});

test.each([
  ['저는 암이 있었어요.', '암 기억은 지워 줘.', '암'],
  ['저는 술을 끊었어요.', '술 끊은 기억 지워 줘.', '술 끊은'],
  [peanut, '알레르기 기억 지워 줘.', '알레르기'],
  [peanut, '땅콩알레르기 기억 지워 줘.', '땅콩알레르기'],
  [peanut, '땅콩 못 먹는다는 거 잊어줘.', '땅콩'],
  ['저는 아침마다 운동해요.', '아침 운동한다는 기억 잊어줘.', '운동'],
  ['저는 내년에 이사할 계획이에요.', '이사 계획 취소됐어.', '이사'],
  ['저는 비염이 있어요.', '내 비염 기록이랑 기억 지워줄 수 있어?', '비염'],
  ['엄마가 당뇨가 있어요.', '당뇨 기억 지워 줘.', '당뇨'],
  ['저는 회사까지 걸어서 다녀요.', '회사 얘기는 이제 지워도 돼.', '회사'],
])('%s is removed at once by "%s"', async (own, message, target) => {
  await tell(own, '저는 커피를 좋아해요.');
  const said = await f.say(message, [forget(target)], elsewhere);
  expect(row(said)).toEqual(['forget done']);
  expect(await f.memories()).toEqual(['저는 커피를 좋아해요.']);
});

test.each([
  ['대장염 기억을 대장암이 있어요로 고쳐 줘.', '대장암이 있어요.'],
  ['대장염 기억을 대장암으로 고쳐 줘.', '대장암이 있어요.'],
  ['대장염이 아니라 대장암으로 고쳐 줘.', '대장암이 있어요.'],
  ['대장염 기억을 대장암이 있다고 고쳐 줘.', '대장암이 있어요.'],
])('"%s" corrects the name', async (message, text) => {
  await tell(colitis);
  const from = message.replace(/\.$/u, '');
  const said = await f.say(message, [change('대장염', text, from)], elsewhere);
  expect(row(said)).toEqual(['change done']);
  expect(await f.memories()).toEqual([text]);
});

test.each([
  ['a wrong name', '대장염 기억을 대장암으로 고쳐 줘.', '대장선종이 있어요.'],
  [
    'a lost relative',
    '대장염 기억을 엄마가 대장암이 있다고 고쳐 줘.',
    '대장암이 있어요.',
  ],
  [
    'a request for another item',
    '비염 기억을 천식으로 고쳐 줘.',
    '천식이 있어요.',
  ],
])('a correction with %s changes nothing', async (_, message, text) => {
  await tell(colitis);
  const from = message.replace(/\.$/u, '');
  const said = await f.say(message, [change('대장염', text, from)]);
  expect(row(said)[0]).toContain('change failed');
  expect(await f.memories()).toEqual([colitis]);
});

test.each([
  ['another allergy', peanut, '저는 우유 알레르기가 있어요.', '땅콩'],
  ['a relative', '엄마가 당뇨가 있어요.', '저는 당뇨가 없어요.', '당뇨'],
])('a new fact about %s replaces nothing', async (_, own, next, target) => {
  await tell(own);
  await f.say(next, [change(target, next, next)]);
  expect(await f.memories()).toEqual([own, next].sort());
});

test('a new dose takes the place of the old one', async () => {
  await tell('저는 혈압약 5mg을 먹어요.');
  const message = '혈압약 기억을 10mg으로 바꿔 줘.';
  await f.say(message, [change('혈압약', '혈압약 10mg을 먹어요.', message)]);
  expect(await f.memories()).toEqual(['혈압약 10mg을 먹어요.']);
});
