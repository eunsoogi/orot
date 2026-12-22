import { spokenStatement } from '../spokenStatement';

const allergy = '저는 땅콩 알레르기가 있어요.';

test.each([
  ['the exact sentence', `${allergy} 이거 기억해 줘.`, allergy, allergy],
  [
    'a request asked as a question',
    `${allergy} 꼭 기억해 줄래?`,
    allergy,
    allergy,
  ],
  [
    'other spacing and punctuation',
    allergy,
    '저는 땅콩알레르기가 있어요',
    allergy,
  ],
  [
    'speech without punctuation',
    '저는 땅콩 알레르기가 있어요 이거 기억해 줘',
    allergy,
    '저는 땅콩 알레르기가 있어요',
  ],
  [
    'the whole line with its request',
    `${allergy} 기억해 줘.`,
    `${allergy} 기억해 줘.`,
    allergy,
  ],
  [
    'one sentence of several',
    `저는 매일 걸어요. ${allergy} 기억해 줘.`,
    allergy,
    allergy,
  ],
  [
    'several sentences',
    `저는 매일 걸어요. ${allergy}`,
    `저는 매일 걸어요. ${allergy}`,
    `저는 매일 걸어요. ${allergy}`,
  ],
  [
    'a statement whose verb looks like a request',
    '저는 매일 혈압을 기록해.',
    '저는 매일 혈압을 기록해',
    '저는 매일 혈압을 기록해.',
  ],
  [
    'an English request',
    'Please remember that I am allergic to peanuts.',
    'i am allergic to peanuts',
    'I am allergic to peanuts.',
  ],
])('returns the transcript’s own text for %s', (_, line, proposed, saved) => {
  expect(spokenStatement(line, proposed)).toBe(saved);
  // The saved text names itself, so storage can prove the same span again.
  expect(spokenStatement(line, saved)).toBe(saved);
});

test.each([
  ['a changed word', allergy, '저는 호두 알레르기가 있어요.'],
  ['a dropped negation', '저는 술을 안 마셔요.', '저는 술을 마셔요.'],
  ['an added statement', allergy, `${allergy} 저는 매일 걸어요.`],
  ['part of a sentence', allergy, '땅콩 알레르기가 있어요.'],
  ['only the request', '이거 기억해 줘.', '이거 기억해 줘.'],
  ['a refusal in the line', `${allergy} 이 내용은 저장하지 마.`, allergy],
  ['a supposition', `만약에 말이야. ${allergy}`, allergy],
  [
    'a question',
    '저는 땅콩 알레르기가 있어요?',
    '저는 땅콩 알레르기가 있어요?',
  ],
  ['a secret', '제 비밀번호는 사과예요.', '제 비밀번호는 사과예요.'],
  ['an empty proposal', allergy, ' . '],
  ['a missing proposal', allergy, undefined],
])('refuses %s', (_, line, proposed) => {
  expect(spokenStatement(line, proposed)).toBeUndefined();
});
