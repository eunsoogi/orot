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
const row = ({ lines }: Awaited<ReturnType<Fixture['say']>>) =>
  lines.map(({ action, state, reason }) =>
    [action, state, reason].filter(Boolean).join(' '),
  );
const items = ['memory', 'record'] as const;
type Item = (typeof items)[number];
const stored = (item: Item) => (item === 'memory' ? f.memories() : f.records());
const tell = async (item: Item, ...sentences: string[]) => {
  for (const own of sentences) await f.say(own, [save(own, own, item)]);
};
const diabetes = '저는 당뇨가 있어요.';
const medicine = '저는 당뇨약을 먹어요.';
const cancer = '저는 대장암이 있어요.';

describe.each(items)('a %s that a request calls by another name', item => {
  const requested = (sentence: string) =>
    item === 'record' ? sentence.replace('기억', '기록') : sentence;
  test.each([
    ['당뇨병 기억 지워 줘.', '당뇨병', [diabetes], []],
    // The model can also give the name that is stored.
    ['당뇨병 기억 지워 줘.', '당뇨', [diabetes], []],
    ['임신성 당뇨 기억 지워 줘.', '임신성 당뇨', [diabetes], []],
    ['당뇨 기억 지워 줘.', '당뇨', ['저는 당뇨병이 있어요.'], []],
    ['당뇨 기억 지워 줘.', '당뇨', [diabetes, medicine], [medicine]],
    ['당뇨약 기억 지워 줘.', '당뇨약', [diabetes, medicine], [diabetes]],
  ])('%s (%s) means the one that fits', async (message, words, own, left) => {
    await tell(item, ...own);
    const said = await f.say(
      requested(message),
      [forget(words, item)],
      elsewhere,
    );
    expect(row(said)).toEqual(['forget done']);
    expect(await stored(item)).toEqual(left);
  });

  test('is corrected', async () => {
    await tell(item, diabetes);
    const message = requested('당뇨병 기억을 고혈압으로 고쳐 줘.');
    const said = await f.say(
      message,
      [change('당뇨병', '고혈압이 있어요.', message, item)],
      elsewhere,
    );
    expect(row(said)).toEqual(['change done']);
    expect(await stored(item)).toEqual(['고혈압이 있어요.']);
  });

  test('stays when several fit, whichever one the model picks', async () => {
    const own = [medicine, '저는 당뇨식을 먹어요.'];
    await tell(item, ...own);
    for (const words of ['당뇨', '당뇨약']) {
      const said = await f.say(
        requested('당뇨 기억 지워 줘.'),
        [forget(words, item)],
        elsewhere,
      );
      expect(row(said)).toEqual(['forget failed unclear']);
    }
    expect(await stored(item)).toEqual([...own].sort());
  });

  test.each(['대장암', '그거', ''])(
    'is unclear when neither name holds the other, and then "그거" (%s) is what the answer looked up',
    async words => {
      await tell(item, cancer);
      const asked = await f.say(
        requested('대장염 기억 지워 줘.'),
        [forget('대장염', item)],
        { ...elsewhere, read: [cancer] },
      );
      expect(row(asked)).toEqual(['forget failed unclear']);
      expect(await stored(item)).toEqual([cancer]);
      const said = await f.say(
        '그거 지워 줘.',
        [forget(words, item)],
        elsewhere,
      );
      expect(row(said)).toEqual(['forget done']);
      expect(await stored(item)).toEqual([]);
    },
  );
});

test('"방금 저장한 거" means the newest line of the conversation', async () => {
  await tell('memory', diabetes, cancer);
  const said = await f.say('방금 저장한 거 지워 줘.', [forget('')]);
  expect(row(said)).toEqual(['forget done']);
  expect(await f.memories()).toEqual([diabetes]);
});

test('a fact about a friend is kept only on request, with its source', async () => {
  const fact = '친구가 땅콩 알레르기가 있어.';
  const untold = await f.say(fact, [save(fact, fact)]);
  expect(untold.lines).toEqual([]);
  expect(await f.memories()).toEqual([]);
  const asked = `${fact} 기억해 줘`;
  for (const proposed of [[save(fact, fact)], []]) {
    const said = await f.say(asked, proposed);
    if (proposed.length) {
      expect(row(said)).toEqual(['save done']);
      expect(await f.sourceOf(fact)).toEqual([said.requestId]);
    }
    expect(await f.memories()).toEqual([fact]);
  }
  await f.say('친구 비밀번호는 1234야. 기억해 줘', [
    save('친구 비밀번호는 1234야.', '친구 비밀번호는 1234야'),
  ]);
  expect(await f.memories()).toEqual([fact]);
});
