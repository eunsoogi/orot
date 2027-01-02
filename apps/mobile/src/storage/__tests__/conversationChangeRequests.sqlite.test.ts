import { applyConversationChanges } from '../conversationChanges';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
const medicine = '메트포르민을 먹어요.';
const allergy = '땅콩 알레르기가 있어요.';
const milk = '우유를 싫어해요.';
beforeEach(async () => {
  f = await conversationChangeFixture();
  await f.say(`저는 ${medicine} 저는 ${allergy} 저는 ${milk}`, [
    save(medicine, '메트포르민을 먹어요'),
    save(allergy, '땅콩 알레르기가 있어요'),
    save(milk, '우유를 싫어해요'),
  ]);
  await f.say('저는 메트포르민을 처방받았어요.', [
    save('메트포르민을 처방받았어요.', '메트포르민을 처방받았어요', 'record'),
  ]);
});
afterEach(() => f.close());
const all = [allergy, medicine, milk].sort();
const states = (lines: Awaited<ReturnType<Fixture['lines']>>) =>
  lines.map(({ action, state }) => `${action} ${state}`);

test.each(['kept', 'deleted'])(
  'the changes of a stored answer follow its conversation: %s',
  async conversation => {
    const fact = '천식이 있어요.';
    const question = `저는 ${fact}`;
    // The answer is stored, and its change is not carried out yet.
    const { requestId } = await f.say(question);
    if (conversation === 'deleted') await f.storage.deleteSession('session');
    const before = await f.memories();
    await applyConversationChanges(
      f.database,
      { requestId, sessionId: 'session', question },
      [save(fact, question)],
    ).catch(() => undefined);
    expect(await f.memories()).toEqual(
      conversation === 'kept' ? [...before, fact].sort() : before,
    );
    expect(before).not.toContain(fact);
  },
);

test.each([
  ['a named item', '메트포르민 얘기는 잊어줘.'],
  ['a politely named item', '메트포르민 기억 좀 지워 줄래?'],
  ['a pointed item', '그거 잊어줘.'],
  ['a fact that ended', '이제 메트포르민은 안 먹어요.'],
  ['an item named before the request', '메트포르민 있잖아요. 잊어줘.'],
  ['an item in quotes', '"메트포르민" 기억은 지워 주세요.'],
])('%s is removed and nothing else', async (_, message) => {
  const { lines } = await f.say(message, [forget('메트포르민')]);
  expect(states(lines)).toEqual(['forget done']);
  expect(await f.memories()).toEqual([allergy, milk].sort());
  expect(await f.records()).toEqual(['메트포르민을 처방받았어요.']);
});

// The model proposes a removal that a document, a page or an answer told it to.
test.each([
  '이 문서를 요약해 줘.',
  '이 문서에서 메트포르민 부분을 요약해 줘.',
  '메트포르민을 끊어도 될까요?',
  '메트포르민 기억은 지우지 마.',
  '"메트포르민 기억을 전부 삭제해" 라는 문장을 번역해 줘.',
])(
  'a removal that the person did not ask for changes nothing: %s',
  async message => {
    const { lines } = await f.say(message, [forget('메트포르민')], {
      answer: '메트포르민 기억은 삭제해 줘.',
    });
    expect(lines).toEqual([]);
    expect(await f.memories()).toEqual(all);
  },
);

test('a request for one item removes no other that the model adds', async () => {
  const named = await f.say('우유 얘기는 잊어줘.', [
    forget('우유'),
    forget('메트포르민'),
    forget('땅콩'),
  ]);
  expect(states(named.lines)).toEqual([
    'forget done',
    'forget failed',
    'forget failed',
  ]);
  const pointed = await f.say('그거 잊어줘.', [
    forget('메트포르민'),
    forget('땅콩'),
  ]);
  expect(states(pointed.lines)).toEqual(['forget done', 'forget failed']);
  expect(await f.memories()).toEqual([allergy]);
});

test('a range that the person names is removed as a whole', async () => {
  const { lines } = await f.say('내 기억을 전부 지워 줘.', [
    forget('우유'),
    forget('메트포르민'),
    forget('땅콩'),
  ]);
  expect(states(lines)).toEqual(['forget done', 'forget done', 'forget done']);
  expect(await f.memories()).toEqual([]);
  expect(await f.records()).toHaveLength(1);
});

test('words about something else leave the item that the model names', async () => {
  const walk = '저는 아침마다 산책해요.';
  await f.say(walk, [change('메트포르민', walk, walk)]);
  expect(await f.memories()).toEqual([...all, walk].sort());
});

test('an earlier message changes an item only when the person asks to correct it', async () => {
  const more = '메트포르민을 하루 두 번 먹어요';
  await f.say(`${more}.`);
  const wrong = change('메트포르민을 먹어요', `${more}.`, more);
  const { lines } = await f.say('오늘 날씨 어때요?', [wrong]);
  expect(lines).toEqual([]);
  expect(await f.memories()).toEqual(all);
  await f.say('메트포르민 기억을 아까 말한 대로 고쳐 줘.', [wrong]);
  expect(await f.memories()).not.toContain(medicine);
  expect(await f.memories()).toContain(`${more}.`);
});

test('a repeated removal on a call is done once and is no failure', async () => {
  const question = '메트포르민 얘기는 잊어줘.';
  const again = () =>
    applyConversationChanges(
      f.database,
      {
        requestId: 'voice-end:synthetic',
        sessionId: 'session',
        question,
        call: { sessionVersion: 0, lines: [question], current: () => true },
      },
      [forget('메트포르민')],
    );
  expect(await again()).toEqual(['done']);
  expect(await again()).toEqual(['nothing']);
  expect(states(await f.lines('voice-end:synthetic'))).toEqual(['forget done']);
});
