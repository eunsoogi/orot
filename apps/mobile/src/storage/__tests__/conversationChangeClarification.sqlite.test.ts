import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

const question = '어떤 약을 말씀하시는 건가요?';
const before = '저는 혈압약을 먹어요.';
const statement = '이제 그 약은 안 먹어요.';
const resolved = '이제 혈압약은 안 먹어요.';

test.each([
  [statement, 'save'],
  ['이제 그거 안 먹어요.', 'change'],
  ['이제 이거 안 먹어요.', 'forget'],
] as const)(
  'an unresolved reference is silent even when the model proposes %s / %s',
  async (said, action) => {
    const f = await conversationChangeFixture();
    try {
      await f.say(before, [save(before, before)], { sessionId: 'another' });
      const offered =
        action === 'save'
          ? save('이제 엉뚱한약을 먹어요.', said)
          : action === 'change'
            ? change(before, resolved, said)
            : forget(before);
      const { lines } = await f.say(said, [offered], { answer: question });
      expect(lines).toEqual([]);
      expect(await f.memories()).toEqual([before]);
    } finally {
      f.close();
    }
  },
);

test.each([true, false])(
  'a name answering the clarification completes the user statement, with a prior memory: %s',
  async exists => {
    const f = await conversationChangeFixture();
    try {
      if (exists)
        await f.say(before, [save(before, before)], { sessionId: 'another' });
      await f.say(statement, [], { answer: question });
      const { lines, requestId } = await f.say('혈압약이요.', []);
      expect(lines).toMatchObject([
        { action: exists ? 'change' : 'save', state: 'done' },
      ]);
      expect(await f.memories()).toEqual([resolved]);
      expect(await f.sourceOf(resolved)).toEqual([requestId]);
    } finally {
      f.close();
    }
  },
);

test.each(['different conversation', 'intervening turn', 'without a question'])(
  'a bare name cannot complete a statement: %s',
  async scenario => {
    const f = await conversationChangeFixture();
    try {
      await f.say(statement, [], {
        answer: scenario === 'without a question' ? '알겠습니다.' : question,
      });
      if (scenario === 'intervening turn')
        await f.say('오늘 날씨는?', [], { answer: '무엇이 궁금하세요?' });
      const { lines } = await f.say(
        '혈압약이요.',
        [],
        scenario === 'different conversation' ? { sessionId: 'another' } : {},
      );
      expect(lines).toEqual([]);
      expect(await f.memories()).toEqual([]);
    } finally {
      f.close();
    }
  },
);

test('the same name in an independent fact is preserved', async () => {
  const f = await conversationChangeFixture();
  try {
    const allergy = '혈압약에 알레르기가 있어요.';
    await f.say(allergy, [save(allergy, allergy)], { sessionId: 'another' });
    await f.say(statement, [], { answer: question });
    const { lines } = await f.say('혈압약이요.', []);
    expect(lines).toMatchObject([{ action: 'save', state: 'done' }]);
    expect(await f.memories()).toEqual([allergy, resolved].sort());
  } finally {
    f.close();
  }
});

test('naming the medicine updates a memory written with 복용', async () => {
  const f = await conversationChangeFixture();
  try {
    const old = '혈압약을 복용하고 있어요.';
    await f.say(old, [save(old, old)], { sessionId: 'another' });
    await f.say('이제 그 약은 끊었어요.', [], { answer: question });
    const { lines } = await f.say('혈압약이요.', []);
    expect(lines).toMatchObject([{ action: 'change', state: 'done' }]);
    expect(await f.memories()).toEqual(['이제 혈압약은 끊었어요.']);
  } finally {
    f.close();
  }
});

test('a clarification leaves the same medicine of a relative intact', async () => {
  const f = await conversationChangeFixture();
  try {
    const relative = '어머니가 혈압약을 먹어요.';
    for (const own of [before, relative])
      await f.say(own, [save(own, own)], { sessionId: 'another' });
    await f.say(statement, [], { answer: question });
    const { lines } = await f.say('혈압약이요.', []);
    expect(lines).toMatchObject([{ action: 'change', state: 'done' }]);
    expect(await f.memories()).toEqual([relative, resolved].sort());
  } finally {
    f.close();
  }
});
