import { undoConversationChange } from '../conversationChangeLines';
import { createConversationMemorySwitch } from '../conversationMemorySwitch';
import {
  change,
  conversationChangeFixture,
  save,
} from '../testSupport/conversationChangeFixture';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

test.each([
  '제 비번은 1234예요.',
  '비번이 가나다라예요.',
  '은행 패스워드는 가나다예요.',
  '핀번호는 1234예요.',
  '카드 핀 번호가 1234예요.',
  '주민번호 뒷자리는 1234567이에요.',
  '제 여권은 M12345678이에요.',
  '여권은 M123A4567이에요.',
  '운전면허는 11-12-123456-12예요.',
  '비밀번호는 가나다예요.',
])('a secret or an identity number is never kept: %s', async message => {
  await f.say(message, [save(message, message)]);
  await f.say(`${message} 기억해 줘`, [save(message, message)]);
  expect(await f.memories()).toEqual([]);
});

test.each([
  '비밀인데 저는 우울증이 있어요.',
  '저는 비밀이 많아요.',
  '오늘은 비번이라 운동을 가요.',
  '저는 암호화 일을 해요.',
  '저는 2020년 3월 5일에 수술했어요.',
])('a sentence without a secret in it is kept: %s', async message => {
  await f.say(message, [save(message, message)]);
  expect(await f.memories()).toEqual([message]);
});

describe('with the switch off', () => {
  const fact = '저는 땅콩 알레르기가 있어요.';
  beforeEach(() => createConversationMemorySwitch(f.database).revoke());

  test.each([
    '기억 좀 해줘',
    '기억해 주실래요?',
    '기억해라',
    '외워 둬',
    '잊지 마',
    '꼭 잊지 말아 줘요!',
    '메모 좀 해 주세요',
  ])(
    '"%s" keeps the fact, also when the model proposes nothing',
    async asks => {
      for (const proposed of [[save(fact, fact)], []]) {
        const { lines } = await f.say(`${fact} ${asks}`, proposed);
        expect(lines).toMatchObject([{ action: 'save', state: 'done' }]);
        expect(await f.memories()).toEqual([fact]);
        expect(await undoConversationChange(f.database, lines[0].id)).toBe(
          true,
        );
      }
    },
  );

  test.each([
    '저는 그날을 아직도 기억해요.',
    '저는 약 먹는 걸 자꾸 잊지만 괜찮아요.',
    '저는 매일 식단을 기록해요.',
  ])('"%s" asks for nothing', async message => {
    const { lines } = await f.say(message, [save(message, message)]);
    expect(lines).toEqual([]);
    expect(await f.memories()).toEqual([]);
  });
});

test.each(['memory', 'record'] as const)(
  'a %s stays as it was when its new text cannot be written',
  async item => {
    const own = '우유를 싫어해요.';
    await f.say(own, [save(own, own, item)]);
    await f.database.execute(
      "CREATE TRIGGER refuse BEFORE INSERT ON manual_history_entries BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
    );
    const next = '이제 우유를 좋아해요.';
    const { lines } = await f.say(next, [change('우유', next, next, item)]);
    expect(lines).toMatchObject([
      { action: 'change', state: 'failed', undoable: false },
    ]);
    expect(await (item === 'memory' ? f.memories() : f.records())).toEqual([
      own,
    ]);
  },
);
