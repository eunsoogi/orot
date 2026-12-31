import { createConversationMemorySwitch } from '../conversationMemorySwitch';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../ordinaryConversationMemoryEnrollment';
import {
  conversationChangeFixture,
  save,
} from '../testSupport/conversationChangeFixture';

const told = '저는 당뇨가 있고 아침마다 메트포르민 500mg을 먹어요.';
const facts = [
  save('당뇨가 있어요.', '당뇨가 있고'),
  save(
    '아침마다 메트포르민 500mg을 먹어요.',
    '아침마다 메트포르민 500mg을 먹어요',
  ),
];
type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => {
  jest.restoreAllMocks();
  f.close();
});

const shape = (lines: Awaited<ReturnType<Fixture['lines']>>) =>
  lines.map(({ item, action, state, undoable }) =>
    [item, action, state, undoable ? 'undo' : ''].join(' ').trim(),
  );

test('one message with two facts gives two memories with their own message', async () => {
  const { requestId, lines } = await f.say(told, facts);
  expect(await f.memories()).toEqual([
    '당뇨가 있어요.',
    '아침마다 메트포르민 500mg을 먹어요.',
  ]);
  expect(shape(lines)).toEqual([
    'memory save done undo',
    'memory save done undo',
  ]);
  for (const text of await f.memories())
    expect(await f.sourceOf(text)).toEqual([requestId]);
});

test.each([
  ['a negation', '페니실린은 안 맞아요.', '페니실린이 맞아요.'],
  ['a doubt', '저는 천식인 것 같아요.', '천식이 있어요.'],
  ['an amount', '저는 혈압약 5mg을 먹어요.', '혈압약 50mg을 먹어요.'],
  ['a date', '작년에 맹장 수술을 했어요.', '맹장 수술을 했어요.'],
  [
    'a missing fact',
    '땅콩을 먹으면 두드러기가 나요.',
    '땅콩 알레르기가 있어요.',
  ],
])(
  'a sentence that changes %s is replaced with the own words',
  async (_, own, written) => {
    await f.say(own, [save(written, own.replace(/\.$/u, ''))]);
    expect(await f.memories()).toEqual([own]);
  },
);

test.each([
  ['an AI statement', '고마워요.', save('고혈압이 있어요.', '고혈압이 있어요')],
  ['a guess', '혹시 제가 당뇨인가?', save('당뇨가 있어요.', '제가 당뇨인가')],
  [
    'a question',
    '저는 천식이 있나요?',
    save('천식이 있어요.', '저는 천식이 있'),
  ],
  [
    'what the person refuses to keep',
    '저는 매일 5km를 걸어요. 이건 기억하지 마.',
    save('매일 5km를 걸어요.', '매일 5km를 걸어요'),
  ],
  [
    'a password',
    '제 비밀번호는 synthetic1234예요.',
    save('비밀번호는 synthetic1234예요.', '비밀번호는 synthetic1234예요'),
  ],
  [
    'an ID number',
    '제 번호는 900101-1234567이에요.',
    save('번호는 900101-1234567이에요.', '번호는 900101-1234567이에요'),
  ],
])('%s is not kept', async (_, question, proposed) => {
  const { lines } = await f.say(question, [proposed], {
    answer: '고혈압이 있어요.',
  });
  expect(await f.memories()).toEqual([]);
  expect(lines).toEqual([]);
});

test('"내 병을 기억해봐" keeps what was said earlier, here or in another conversation', async () => {
  const earlier = await f.say('저는 갑상선 질환이 있어요.', [], {
    sessionId: 'earlier',
  });
  const said = await f.say('저는 천식이 있어요.');
  await f.say('내 병을 기억해봐', [
    save('천식이 있어요.', '저는 천식이 있어요'),
    save('갑상선 질환이 있어요.', '저는 갑상선 질환이 있어요'),
    save('위염이 있어요.', '위염이 있어요'),
  ]);
  expect(await f.memories()).toEqual([
    '갑상선 질환이 있어요.',
    '천식이 있어요.',
  ]);
  expect(await f.sourceOf('천식이 있어요.')).toEqual([said.requestId]);
  expect(await f.sourceOf('갑상선 질환이 있어요.')).toEqual([
    earlier.requestId,
  ]);
});

test('"기억해" is carried out also when the model proposed nothing', async () => {
  const { lines } = await f.say(
    '저는 매운 음식을 못 먹어요. 이 내용 기억해 줘.',
  );
  expect(await f.memories()).toEqual(['저는 매운 음식을 못 먹어요.']);
  expect(shape(lines)).toEqual(['memory save done undo']);
});

test('the switch stops only what nobody asked for', async () => {
  await createConversationMemorySwitch(f.database).revoke();
  const quiet = await f.say(told, facts);
  expect(quiet.lines).toEqual([]);
  expect(await f.memories()).toEqual([]);
  await f.say('저는 당뇨가 있어요. 기억해 줘.', [
    save('당뇨가 있어요.', '저는 당뇨가 있어요'),
  ]);
  expect(await f.memories()).toEqual(['당뇨가 있어요.']);
});

test.each(['reply-preferences', 'authored-routine', 'authored-note'] as const)(
  'a person who turned %s off starts with the one switch off',
  async scope => {
    const earlier = createOrdinaryConversationMemoryEnrollmentStore(
      f.database,
      scope,
    );
    const owner = createConversationMemorySwitch(f.database);
    expect(await owner.read()).toBe('on');
    await earlier.replace(await earlier.read(), 'a'.repeat(64), () => true);
    expect(await owner.read()).toBe('on');
    await earlier.replace(await earlier.read(), null, () => true);
    expect(await owner.read()).toBe('off');
    await owner.enable();
    expect(await owner.read()).toBe('on');
  },
);

test('a fact that is stored already gives no second memory and no line', async () => {
  await f.say(told, facts);
  const again = await f.say('말했듯이 저는 당뇨가 있어요.', [
    save('당뇨가 있어요.', '저는 당뇨가 있어요'),
  ]);
  expect(again.lines).toEqual([]);
  await f.say('과거 기록이에요. 저는 천식이 있어요.', [
    save('천식이 있어요.', '저는 천식이 있어요', 'record'),
  ]);
  const held = await f.say('저는 천식이 있어요.', [
    save('천식이 있어요.', '저는 천식이 있어요'),
  ]);
  expect(held.lines).toEqual([]);
  expect(await f.memories()).toHaveLength(2);
});
