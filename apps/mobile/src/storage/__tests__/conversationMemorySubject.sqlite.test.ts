import {
  conversationChangeFixture,
  save,
} from '../testSupport/conversationChangeFixture';

test.each([
  ['매일 책을 읽어요.', '저는 주말마다 책을 읽습니다.', true],
  ['매일 책을 읽어요.', 'I read books every Monday.', true],
  ['매일 영어를 공부해요.', '매일 한국어를 공부해요.', false],
  ['매일 피아노를 연습해요.', '매일 기타를 연습해요.', false],
  [
    '앞으로 답변은 짧게 받고 싶어요.',
    'For future replies, I prefer detailed answers.',
    true,
  ],
  [
    '앞으로 답변은 짧게 받고 싶어요.',
    '앞으로 답변은 영어로 받고 싶어요.',
    false,
  ],
  [
    '앞으로 답변은 표로 받고 싶어요.',
    '앞으로 한 번에 한 질문씩 듣고 싶어요.',
    false,
  ],
  ['저는 수국 프로젝트를 해요.', ' 저는  수국 프로젝트를 해요', true],
  // Two free sentences may share a subject. The app does not guess that.
  ['저는 수국 프로젝트를 해요.', '저는 수국 프로젝트를 끝냈어요.', false],
])(
  '%s, then %s: the newer one replaces it is %s',
  async (first, second, same) => {
    const f = await conversationChangeFixture();
    try {
      await f.say(first, [save(first, first)]);
      const newer = await f.say(second, [save(second, second)]);
      // A sentence that says the same again leaves the first one and no line.
      const repeated = first.trim() === '저는 수국 프로젝트를 해요.' && same;
      expect(await f.memories()).toEqual(
        repeated ? [first] : same ? [second.trim()] : [first, second].sort(),
      );
      expect(newer.lines.map(line => line.action)).toEqual(
        repeated ? [] : [same ? 'change' : 'save'],
      );
    } finally {
      f.close();
    }
  },
);
