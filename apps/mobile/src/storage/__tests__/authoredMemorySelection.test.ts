import {
  conversationHistoryIntent,
  hasConversationMemoryCommand,
} from '../../manualHistory/conversationHistoryIntent';
import { exactAuthoredMemorySentence } from '../authoredMemorySelection';

test.each([
  ['저는 라일락 프로젝트의 데모를 금요일에 진행해요.', '이 내용을 기억해 줘.'],
  [
    'I keep a separate drawing journal for each project.',
    'Please remember this.',
  ],
])(
  'only the exact same-turn statement can be approved: %s',
  (statement, reminder) => {
    const request = statement + ' ' + reminder;
    expect(hasConversationMemoryCommand(request)).toBe(true);
    expect(conversationHistoryIntent(request)).toBe(statement);
    expect(exactAuthoredMemorySentence(request, statement)).toBe(true);
    expect(exactAuthoredMemorySentence(request, reminder)).toBe(false);
    expect(exactAuthoredMemorySentence(request, statement.slice(2))).toBe(
      false,
    );
  },
);

test.each([
  'I prefer the plum palette. I also sketch on Fridays. Please remember this.',
  'I wrote “the old answer is final”. Please remember this.',
  'I cannot share my password. Please remember this.',
  '저는 이 문장을 보관하지 말라고 했어요. 이 내용을 기억해 줘.',
  'I prefer the lilac palette? Please remember this.',
  'I am not asking you to save anything. Please remember this.',
  'I do not consent to retention of this. Please remember this.',
  'I do not authorize retention of this. Please remember this.',
  'I request deletion of this note. Please remember this.',
  'I would like this removed from memory. Please remember this.',
  '저는 이 메모를 기억에서 지우고 싶어요. 이 내용을 기억해 줘.',
  '저는 이 내용 저장에 동의하지 않아요. 이 내용을 기억해 줘.',
  'I do not want this saved. Please remember this.',
  'I would rather you forget this. Please remember this.',
  '저는 이 내용을 남기고 싶지 않아요. 이 내용을 기억해 줘.',
  'I keep a drawing journal. Please remember this. Do not save it.',
  '저는 매주 그림을 그려요. 이 내용 기억해 줘. 기록하지 마세요.',
])('an unauthorizable request remains local: %s', request => {
  expect(hasConversationMemoryCommand(request)).toBe(true);
  expect(conversationHistoryIntent(request)).toBeUndefined();
  expect(exactAuthoredMemorySentence(request, 'Please remember this.')).toBe(
    false,
  );
  expect(exactAuthoredMemorySentence(request, '이 내용을 기억해 줘.')).toBe(
    false,
  );
});

test('colon control, legacy explicit reference, and ordinary prose retain their boundaries', () => {
  const statement = '저는 라일락 프로젝트의 데모를 금요일에 진행해요.';
  const prefixed = '기억해 줘: ' + statement;
  expect(conversationHistoryIntent(prefixed)).toBe(statement);
  expect(exactAuthoredMemorySentence(prefixed, statement)).toBe(true);
  expect(conversationHistoryIntent('이 보고서 기억해 줘.')).toBeUndefined();
  expect(hasConversationMemoryCommand(statement)).toBe(false);
});

test('a cue mentioned as prose is never reclassified; a standalone split-line cue is explicit', () => {
  expect(
    hasConversationMemoryCommand('Translate the phrase Please remember this.'),
  ).toBe(false);
  expect(hasConversationMemoryCommand('Please remember this.')).toBe(false);
  expect(
    hasConversationMemoryCommand(
      'The lilac project demo takes place each Friday. Please remember this.',
    ),
  ).toBe(false);
  expect(
    hasConversationMemoryCommand(
      'The last report contains a synthetic number. Please remember this.',
    ),
  ).toBe(false);
  const revised = 'I no longer use the old drawing notebook.';
  const request = revised + '\nPlease remember this.';
  expect(conversationHistoryIntent(request)).toBe(revised);
  expect(exactAuthoredMemorySentence(request, revised)).toBe(true);
  expect(
    exactAuthoredMemorySentence(request, 'I use the old drawing notebook.'),
  ).toBe(false);
});
