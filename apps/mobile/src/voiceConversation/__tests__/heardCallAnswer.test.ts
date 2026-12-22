import { heardCallAnswers } from '../heardCallAnswer';
import type { ObservedVoiceCaptions } from '../observedVoiceCaptions';

type Line = readonly ['user' | 'assistant', string];
const captions = (...lines: Line[]): ObservedVoiceCaptions => ({
  callId: 'live-1-1',
  status: 'observed_incomplete',
  lines: lines.map(([role, text], index) => ({ order: index + 1, role, text })),
});
const heard = (order: number, text: string) => ({ kind: 'heard', order, text });

test('an answer is the text before the save request, unchanged', () => {
  expect(
    heardCallAnswers()(
      captions(['user', 'Q'], ['assistant', ' A \n'], ['user', 'save']),
      true,
    ),
  ).toEqual(heard(2, ' A \n'));
});

test('blank captions are neither a request nor an answer', () => {
  expect(
    heardCallAnswers()(
      captions(
        ['user', 'Q'],
        ['assistant', 'A'],
        ['user', 'save'],
        ['assistant', ' \n'],
        ['user', ' '],
      ),
      true,
    ),
  ).toEqual(heard(2, 'A'));
});

test('words about a save are skipped until the user asks something new', () => {
  const select = heardCallAnswers();
  const first: Line[] = [
    ['user', 'Q'],
    ['assistant', 'A'],
    ['user', 'save'],
  ];
  expect(select(captions(...first), true)).toEqual(heard(2, 'A'));
  const second: Line[] = [...first, ['assistant', 'saved'], ['user', 'again']];
  expect(select(captions(...second), true)).toEqual(heard(2, 'A'));
  // The line of the request grew by a new question, so its answer counts.
  const grown: Line[] = [
    ...first.slice(0, 2),
    ['user', 'save. Another question'],
    ['assistant', 'B'],
    ['user', 'save'],
  ];
  expect(select(captions(...grown), true)).toEqual(heard(4, 'B'));
});

test('without a spoken answer the stored one is meant, unless its text is missing', () => {
  const select = heardCallAnswers();
  expect(select(undefined, false)).toEqual({ kind: 'stored' });
  expect(select(undefined, true)).toEqual({ kind: 'unknown' });
  expect(select(captions(['user', 'save']), true)).toEqual({ kind: 'unknown' });
  expect(
    select({ ...captions(['assistant', 'A']), truncated: true }, true),
  ).toEqual({ kind: 'unknown' });
});
