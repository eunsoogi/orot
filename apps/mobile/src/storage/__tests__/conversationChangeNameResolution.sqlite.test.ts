import { readMeal } from '@orot/storage';
import { undoConversationChange } from '../conversationChangeLines';
import {
  addAppointment,
  addMeal,
  localTime,
} from '../testSupport/conversationRecords';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

test.each([
  ['저 편두통 있어요.', '전조성 편두통 기억 지워 줘.', '편두통', true],
  ['협심증 있어요.', '안정형 협심증 기억 지워 줘.', '협심증', true],
  ['저는 백혈병 진단받았어요.', '혈병 기억 지워 줘.', '백혈병', true],
  ['저는 직장암이 있어요.', '암 기억 지워 줘.', '직장암', false],
  ['저는 심근염이 있어요.', '심근경색 기억 지워 줘.', '심근염', false],
  [
    '저는 류마티스 관절염이 있어요.',
    '퇴행성 관절염 기억 지워 줘.',
    '류마티스 관절염',
    false,
  ],
])(
  'the whole name resolves %s as asked by %s',
  async (own, request, model, deletes) => {
    await f.say(own, [save(own, own)]);
    const result = await f.say(request, [forget(model)], {
      sessionId: 'another',
    });
    expect(result.lines[0]).toMatchObject({
      state: deletes ? 'done' : 'failed',
    });
    expect(await f.memories()).toEqual(deletes ? [] : [own]);
  },
);

test('the exact name wins over a longer name, including when the model proposed the wrong one', async () => {
  const exact = '저 비염 있어요.';
  const longer = '저는 알레르기 비염이 있어요.';
  for (const text of [exact, longer]) await f.say(text, [save(text, text)]);
  const ask = '비염 기억 지워 줘.';
  const wrong = await f.say(ask, [forget(longer)], { sessionId: 'another' });
  expect(wrong.lines[0]).toMatchObject({ state: 'failed' });
  expect(await f.memories()).toEqual([exact, longer].sort());
  await f.say(ask, [forget(exact)], { sessionId: 'another' });
  expect(await f.memories()).toEqual([longer]);
});

test('an appointment and each dish have their own name, without a particle', async () => {
  await addAppointment(f.database, '은하내과', localTime(3, 10).at);
  const meal = await addMeal(
    f.database,
    ['버섯전골', '현미밥'],
    localTime(-1, 12).at,
  );
  const booked = await f.say('은하내과의원 예약 취소해 줘.', [
    forget('은하내과', 'record'),
  ]);
  expect(booked.lines[0]).toMatchObject({ action: 'forget', state: 'done' });
  const asked = '전골을 제육볶음으로 바꿔 줘.';
  const corrected = await f.say(asked, [
    change('버섯전골', '제육볶음', asked, 'record'),
  ]);
  expect(corrected.lines[0]).toMatchObject({ action: 'change', state: 'done' });
  expect(
    (await readMeal(f.database, meal))?.meal.menuItems.map(({ name }) => name),
  ).toEqual(['제육볶음', '현미밥']);
});

test.each(['change', 'forget'] as const)(
  'a %s of one fact leaves the rest of an earlier compound note, including on undo',
  async action => {
    const previous = '저 발목 관절염 있고 진통제를 먹어요.';
    await f.say(previous, [save(previous, previous)]);
    const ask = '이제 진통제는 안 먹어요.';
    const result = await f.say(ask, [
      action === 'change' ? change('진통제', ask, ask) : forget('진통제'),
    ]);
    expect(result.lines[0]).toMatchObject({ action, state: 'done' });
    expect(
      (await f.memories()).some(text => text.includes('발목 관절염')),
    ).toBe(true);
    expect(
      (await f.memories()).some(text => text.includes('진통제를 먹어요')),
    ).toBe(false);
    expect(await undoConversationChange(f.database, result.lines[0]!.id)).toBe(
      true,
    );
    expect(await f.memories()).toEqual([previous]);
  },
);

test('a conditional earlier note cannot be removed in part by guessing', async () => {
  const previous = '숨이 차면 흡입제를 써요.';
  await f.say(previous, [save(previous, previous)]);
  const result = await f.say('흡입제 기억 지워 줘.', [forget('흡입제')]);
  expect(result.lines[0]).toMatchObject({ state: 'failed' });
  expect(await f.memories()).toEqual([previous]);
});

test.each([
  '응, 그거 지워 줘.',
  '어 그거 지워 줘.',
  '예 그거 지워 줘.',
  '그래 지워 줘.',
  '그럼 그걸로 지워 줘.',
])(
  'acknowledgement plus a reference can only remove the shown item: %s',
  async request => {
    const own = '저는 귓병이 있어요.';
    await f.say(own, [save(own, own)]);
    const wrong = await f.say('감기 그거 지워 줘.', [forget('귓병')], {
      read: [own],
    });
    expect(wrong.lines[0]).toMatchObject({ state: 'failed' });
    await f.say(request, [forget('귓병')]);
    expect(await f.memories()).toEqual([]);
  },
);

test('a correction contrasts the old fact with the replacement, and a deletion never uses the rejected name', async () => {
  const one = '저는 살구 알레르기가 있어요.';
  const two = '저는 자두 알레르기가 있어요.';
  for (const kept of [one, two]) await f.say(kept, [save(kept, kept)]);
  const wrongSide = await f.say('자두 말고 살구 알레르기 지워 줘.', [
    forget(two),
  ]);
  expect(wrongSide.lines[0]).toMatchObject({ state: 'failed' });
  expect(await f.memories()).toEqual([one, two].sort());
  const asked = '살구 말고 자몽 알레르기로 고쳐 줘.';
  const corrected = await f.say(asked, [
    change(one, '자몽 알레르기가 있어요.', asked),
  ]);
  expect(corrected.lines[0]).toMatchObject({ state: 'done', action: 'change' });
  expect(await f.memories()).toEqual(['자몽 알레르기가 있어요.', two].sort());
});

test('an explicit rejection followed by a separate new fact replaces the named item', async () => {
  const old = '저는 복숭아 알레르기가 있어요.';
  const said = '복숭아 알레르기 기억 틀렸어요. 살구 알레르기예요.';
  await f.say(old, [save(old, old)]);
  const { lines } = await f.say(said, [
    change('복숭아 알레르기', '살구 알레르기가 있어요.', '살구 알레르기예요'),
  ]);
  expect(lines[0]).toMatchObject({ action: 'change', state: 'done' });
  expect(await f.memories()).toEqual(['살구 알레르기예요.']);
});
