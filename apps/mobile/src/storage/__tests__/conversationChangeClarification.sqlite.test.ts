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

test.each([
  '어떤 약을 안 드시게 됐나요?',
  '어떤 약을 끊으셨나요?',
  '어떤 약을 말씀하시는 건가요? 약 이름을 알려 주세요.',
  '중단하신 약의 이름이 뭔가요?',
  '복용을 중단하신 약은 무엇인가요?',
])('natural clarification question holds premature edits: %s', async asks => {
  const f = await conversationChangeFixture();
  try {
    const aspirin = '아스피린을 먹어요.';
    for (const own of [before, aspirin])
      await f.say(own, [save(own, own)], { sessionId: 'another' });
    const held = await f.say(statement, [change(before, resolved, statement)], {
      answer: asks,
    });
    expect(held.lines).toEqual([]);
    expect(await f.memories()).toEqual([aspirin, before].sort());
    const next = await f.say('아스피린이요.', []);
    expect(next.lines).toMatchObject([{ action: 'change', state: 'done' }]);
    expect(await f.memories()).toEqual(
      ['이제 아스피린은 안 먹어요.', before].sort(),
    );
  } finally {
    f.close();
  }
});

test.each(['중단하신 약의 이름이 뭔가요?', '복용을 중단하신 약은 무엇인가요?'])(
  'single medicine holds premature edit during %s',
  async asks => {
    const f = await conversationChangeFixture();
    try {
      await f.say(before, [save(before, before)]);
      const held = await f.say(
        statement,
        [change(before, resolved, statement)],
        { answer: asks },
      );
      expect(held.lines).toEqual([]);
      expect(await f.memories()).toEqual([before]);
      const next = await f.say('아스피린이요.', []);
      expect(next.lines).toMatchObject([{ action: 'save', state: 'done' }]);
      expect(await f.memories()).toEqual(
        ['이제 아스피린은 안 먹어요.', before].sort(),
      );
    } finally {
      f.close();
    }
  },
);

test('a clarified medication saves as memory even if the model offers a record', async () => {
  const f = await conversationChangeFixture();
  try {
    await f.say(statement, [], { answer: question });
    const { lines } = await f.say('혈압약이요.', [
      save(resolved, '혈압약이요', 'record'),
    ]);
    expect(lines).toMatchObject([
      { item: 'memory', action: 'save', state: 'done' },
    ]);
    expect(await f.memories()).toEqual([resolved]);
    expect(
      (await f.history.list()).filter(
        entry => !entry.id.startsWith('conversation-local-memory:'),
      ),
    ).toHaveLength(0);
  } finally {
    f.close();
  }
});

test.each([
  '가족분은 어떤 약을 드시나요?',
  '어떤 약국을 이용하시나요?',
  '그 약은 언제부터 드셨나요?',
  '여행할 도시 이름을 알려 주세요.',
])('unrelated question does not join a bare noun reply: %s', async reply => {
  const f = await conversationChangeFixture();
  try {
    await f.say(before, [save(before, before)], { sessionId: 'another' });
    await f.say(statement, [], { answer: reply });
    const { lines } = await f.say('혈압약이요.', []);
    expect(lines).toEqual([]);
    expect(await f.memories()).toEqual([before]);
  } finally {
    f.close();
  }
});

test('non-family title requires explicit request while family history saves', async () => {
  const f = await conversationChangeFixture();
  try {
    const others = [
      '팀장님이 당뇨가 있으세요.',
      '이사님이 당뇨가 있으세요.',
      '과장이 천식이 있어요.',
      '우리 부서 김 과장이 천식이 있어요.',
      '우리 회사 김 이사는 당뇨가 있어요.',
      '우리 회사 사장이 당뇨가 있어요.',
      '우리 회사 대표가 당뇨가 있어요.',
      '우리 회사 대표가 천식이 있어요.',
      '직장 동료가 천식이 있어요.',
    ];
    for (const line of others)
      expect((await f.say(line, [save(line, line)])).lines).toEqual([]);
    expect(await f.memories()).toEqual([]);
    for (const line of others)
      expect(
        (await f.say(`${line} 기억해 줘.`, [save(line, line)])).lines,
      ).toMatchObject([{ action: 'save', state: 'done' }]);
    const own = [
      '운동 부하 검사를 받았어요.',
      '이사 후 부산에 살아요.',
      '이사 계획 취소됐어',
      '제 남동생이 당뇨가 있어요.',
    ];
    for (const line of own) await f.say(line, [save(line, line)]);
    expect(await f.memories()).toEqual([...own, ...others].sort());
  } finally {
    f.close();
  }
});
