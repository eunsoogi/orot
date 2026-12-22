import { historyInput, standingInput, turnInput } from '../keptInput';
import {
  responseFormatLines,
  withBriefGuidance,
  withoutLayout,
  withoutUnused,
} from '../responseFormatText';
import type { AppleNativeSchema } from '../schema-types';

const lines = (question: string, rules = 'Be brief.') => [
  'app: Planning capacity.',
  `user: ${JSON.stringify({ rules, question, evidence: [] })}`,
];
const standing = standingInput(lines('first'));

test('a turn repeats only what changed since the session was built', () => {
  expect(standing).toEqual({
    notes: ['app: Planning capacity.'],
    fields: { rules: 'Be brief.' },
  });
  expect(turnInput(lines('second'), standing)).toEqual([
    'user: {"question":"second","evidence":[]}',
  ]);
  expect(turnInput(lines('second', 'Be exact.'), standing)).toEqual([
    'user: {"rules":"Be exact.","question":"second","evidence":[]}',
  ]);
});

test('a session cannot forget a note or field that is gone', () => {
  expect(turnInput(lines('second').slice(1), standing)).toBeUndefined();
  expect(turnInput(['app: Planning capacity.', 'user: {}'], standing)).toBe(
    undefined,
  );
});

test('history keeps every question, answer and summary', () => {
  const block = (extra: object) =>
    `app: ${JSON.stringify({
      previousConversation: { messages: [{ role: 'user', content: 'q' }] },
      priorDialogue: {
        entries: [{ referenceIndex: 0, answer: 'a', ...extra }],
      },
    })}`;
  expect(historyInput(block({}))).toEqual(['{"question":"q","answer":"a"}']);
  expect(historyInput('app: {"historyLayout":"blocks"}')).toEqual([]);
  expect(
    historyInput(
      'app: {"historyLayout":"blocks","priorDialogueSummary":"s","priorDialogueOmitted":true}',
    ),
  ).toEqual(['{"priorDialogueSummary":"s","priorDialogueOmitted":true}']);
  // A block of another shape is sent as it is rather than shortened.
  expect(historyInput(block({ answer: 1 }))).toEqual([block({ answer: 1 })]);
  expect(historyInput('app: plain note')).toEqual(['app: plain note']);
});

test('the format text is short and leaves every reply field open', () => {
  const text = { kind: 'string' } as const;
  const schema: AppleNativeSchema = {
    kind: 'object',
    name: 'Answer',
    properties: [
      { name: 'answer', schema: text, optional: false },
      {
        name: 'note',
        schema: text,
        optional: true,
        description: 'Optional: copy one sentence.',
      },
      {
        name: 'layout',
        schema: { kind: 'array', item: text },
        optional: false,
        description: `Start here. ${'More rules. '.repeat(300)}`,
      },
    ],
  };
  const short = withBriefGuidance(schema);
  // Only an optional field can be unused; the reply itself always stays.
  expect(withoutUnused(short, ['note', 'answer'])).toMatchObject({
    properties: [{ name: 'answer' }, { name: 'layout' }],
  });
  expect(short).toMatchObject({
    properties: [
      { schema: { kind: 'string' } },
      { schema: { kind: 'string' } },
      { schema: { kind: 'array', item: { kind: 'string' } } },
    ],
  });
  // Every field stays as open as it is for other models.
  expect(JSON.stringify(short)).not.toMatch(/guide|maximumElements/);
  const [answer, note, layout] = responseFormatLines(short);
  expect(answer).toBe('answer: string');
  expect(note).toBe('note (optional): string. copy one sentence.');
  expect(layout).toMatch(
    /^layout: list of string[.] Use \[\] .*[.] Start here[.] .*[.]$/,
  );
  expect(layout!.length).toBeLessThan(1_100);
  // Only the second try, after an answer that began a layout and stopped, is text.
  expect(withoutLayout(schema)).toMatchObject({
    properties: [
      { schema: { kind: 'string' } },
      { schema: { kind: 'string' } },
      { schema: { kind: 'array', maximumElements: 0 } },
    ],
  });
});
