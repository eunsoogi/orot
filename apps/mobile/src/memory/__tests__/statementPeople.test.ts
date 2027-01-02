import { isAboutSomebodyElse, peopleIn } from '../statementPeople';

test.each([
  '과장이 천식이 있어요.',
  '과장님이 당뇨가 있으세요.',
  '우리 부서 김 과장이 천식이 있어요.',
  '우리 회사 김 이사는 당뇨가 있어요.',
  '우리 회사 사장이 당뇨가 있어요.',
  '우리 회사 대표가 당뇨가 있어요.',
  '우리 회사 대표가 천식이 있어요.',
  '이사님이 당뇨가 있으세요.',
  '김 대리가 천식이 있어요.',
  '대학 동기가 당뇨가 있어요.',
  '제 부하가 천식이 있어요.',
])('detects third-party colleague in %s', sentence => {
  expect(peopleIn(sentence).has('other')).toBe(true);
  expect(isAboutSomebodyElse([sentence])).toBe(true);
});

test.each([
  '운동 부하 검사를 받았어요.',
  '저는 운동 부하 검사를 받았어요.',
  '이사 후 부산에 살아요.',
  '저는 이사 후 부산에 살아요.',
  '이사 계획 취소됐어',
  '회사 이사 계획 취소됐어',
  '대표 증상이 두통이에요.',
  '대리 처방 받았어요.',
  '운동 동기 부여가 필요해요.',
])('does not treat non-person homonym as another person in %s', sentence => {
  expect(peopleIn(sentence).size).toBe(0);
  expect(isAboutSomebodyElse([sentence])).toBe(false);
});

test.each(['제 남동생이 당뇨가 있어요.', '어머님이 당뇨가 있으세요.'])(
  'keeps family history distinct from non-family third parties in %s',
  sentence => {
    expect(peopleIn(sentence).size).toBeGreaterThan(0);
    expect(peopleIn(sentence).has('other')).toBe(false);
    expect(isAboutSomebodyElse([sentence])).toBe(false);
  },
);
