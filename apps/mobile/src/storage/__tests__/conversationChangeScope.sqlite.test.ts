import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';
import { addAppointment, localTime } from '../testSupport/conversationRecords';

type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
const milk = '우유를 싫어해요.';
const coffee = '커피를 좋아해요.';
const milkTea = '우유 넣은 홍차를 마셔요.';
const elsewhere = { sessionId: 'elsewhere' };
beforeEach(async () => {
  f = await conversationChangeFixture();
  // Two memories of another conversation. This one has shown neither.
  await f.say(`저는 ${milk} 저는 ${coffee}`, [
    save(milk, '우유를 싫어해요'),
    save(coffee, '커피를 좋아해요'),
  ]);
});
afterEach(() => f.close());
const row = ({ lines }: Awaited<ReturnType<Fixture['say']>>) =>
  lines.map(({ action, state, reason }) =>
    [action, state, reason].filter(Boolean).join(' '),
  );

test.each([
  ['a removal', '그거 지워 줘.', forget('우유')],
  ['a removal without any word for it', '지워 줘.', forget('우유')],
  [
    'a change',
    '그거 이제는 좋아한다고 고쳐 줘.',
    change('우유', '이제는 우유를 좋아해요.', '이제는 좋아한다고'),
  ],
])(
  '%s that names nothing leaves an item that the conversation never showed',
  async (_, message, proposed) => {
    const said = await f.say(message, [proposed], elsewhere);
    expect(row(said)).toEqual([`${proposed.action} failed unclear`]);
    expect(said.lines[0].undoable).toBe(false);
    expect(await f.memories()).toEqual([milk, coffee].sort());
  },
);

test.each(['그거 지워 줘.', '지워 줘.'])(
  'after an answer that showed one item, "%s" removes it at once',
  async message => {
    await f.say('내가 싫어하는 게 뭐였지?', [], {
      ...elsewhere,
      read: [milk],
    });
    const other = await f.say(message, [forget('커피')], elsewhere);
    expect(row(other)).toEqual(['forget failed unclear']);
    const shown = await f.say(message, [forget('우유')], elsewhere);
    expect(row(shown)).toEqual(['forget done']);
    expect(await f.memories()).toEqual([coffee]);
  },
);

test('what the AI looked up for this answer is meant as well', async () => {
  const said = await f.say('아까 그거 지워 줘.', [forget('커피')], {
    ...elsewhere,
    read: [coffee],
  });
  expect(row(said)).toEqual(['forget done']);
  expect(await f.memories()).toEqual([milk]);
});

test('an item of a status line is still known after its text changed', async () => {
  const juice = '주스를 마셔요.';
  await f.say(`저는 ${juice}`, [save(juice, '주스를 마셔요')], elsewhere);
  await f.say(
    '이제 주스는 안 마셔요.',
    [change('주스', '이제 주스를 안 마셔요.', '이제 주스는 안 마셔요')],
    elsewhere,
  );
  const said = await f.say('그거 지워 줘.', [forget('주스')], elsewhere);
  expect(row(said)).toEqual(['forget done']);
  expect(await f.memories()).toEqual([milk, coffee].sort());
});

test('a name that fits several items needs the conversation', async () => {
  await f.say(`저는 ${milkTea}`, [save(milkTea, '우유 넣은 홍차를 마셔요')]);
  const message = '우유 얘기는 지워 줘.';
  const target = forget('우유를 싫어해요');
  const unknown = await f.say(message, [target], elsewhere);
  expect(row(unknown)).toEqual(['forget failed unclear']);
  const known = await f.say(message, [target], { ...elsewhere, read: [milk] });
  expect(row(known)).toEqual(['forget done']);
  expect(await f.memories()).toEqual([coffee, milkTea].sort());
  // The words that only one of them has name it alone.
  const named = await f.say(
    '홍차 얘기는 지워 줘.',
    [forget('홍차')],
    elsewhere,
  );
  expect(row(named)).toEqual(['forget done']);
});

test('the only appointment needs no name, and one of several does', async () => {
  const first = localTime(3, 10);
  await addAppointment(f.database, '서울내과', first.at);
  const cancel = () =>
    f.say('병원 예약 취소해 줘.', [forget('서울내과', 'record')], elsewhere);
  await addAppointment(f.database, '부산치과', localTime(5, 10).at);
  expect(row(await cancel())).toEqual(['forget failed unclear']);
  const day = `${Number(first.written.slice(8, 10))}일`;
  const byDay = await f.say(
    `${day} 예약 취소해 줘.`,
    [forget('서울내과', 'record')],
    elsewhere,
  );
  expect(row(byDay)).toEqual(['forget done']);
  const left = await f.say(
    '병원 예약 취소해 줘.',
    [forget('부산치과', 'record')],
    elsewhere,
  );
  expect(row(left)).toEqual(['forget done']);
});
