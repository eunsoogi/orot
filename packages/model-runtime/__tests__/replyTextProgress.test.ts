import { replyTextProgress } from '../src';

const row = (day: number) =>
  `| ${new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10)} | 걸음 | 없음 |\n`;
/** Real report shapes that repeat words, rows or whole sentences but still say something new. */
const longReplies: [string, string[]][] = [
  ['a table with near-identical rows', Array.from({ length: 600 }, (_, i) => `${i}. ${row(i)}`)],
  ['a table of dates and empty values', Array.from({ length: 600 }, (_, i) => row(i))],
  ['a list', Array.from({ length: 900 }, (_, i) => `- 확인할 질문 ${i + 1}\n`)],
  [
    'a summary with similar sentences',
    Array.from(
      { length: 600 },
      (_, i) => `${(i % 12) + 1}월 평균 심박수는 ${60 + ((i * 7) % 41)}회로 지난달과 비슷합니다. `,
    ),
  ],
];

test.each(longReplies)('%s is progress for its whole length', (_name, parts) => {
  const deltas = replyTextProgress();
  const snapshots = replyTextProgress();
  let text = '';
  for (const part of parts) {
    text += part;
    expect(deltas.delta(part)).toBe(true);
    // A partial JSON snapshot closes the open values again every time.
    expect(snapshots.snapshot(JSON.stringify({ analysis: [{ text }] }))).toBe(true);
  }
  expect(text.length).toBeGreaterThan(8_000);
});

test('a few identical rows or a long rule are still progress', () => {
  const progress = replyTextProgress();
  expect(progress.delta('| 없음 | 없음 |\n'.repeat(10))).toBe(true);
  expect(progress.delta('-'.repeat(200))).toBe(true);
  expect(progress.delta(' 다음 기록입니다.')).toBe(true);
});

test.each([
  ['a word', '없음 '],
  ['a sentence', '오늘 심박수는 평소와 비슷합니다. '],
  ['a paragraph', Array.from({ length: 40 }, (_, i) => `${i}번째 기록입니다. `).join('')],
])('%s repeated over and over stops being progress and new text resumes it', (_name, block) => {
  const deltas = replyTextProgress();
  const snapshots = replyTextProgress();
  let text = '요약: ';
  let last = [true, true];
  for (let i = 0; i < 200; i += 1) {
    text += block;
    last = [deltas.delta(block), snapshots.snapshot(JSON.stringify({ text }))];
  }
  expect(last).toEqual([false, false]);
  expect(deltas.delta('새로운 내용')).toBe(true);
  expect(snapshots.snapshot(JSON.stringify({ text: text + '새로운 내용' }))).toBe(true);
});

test('blank output, closing marks and unchanged snapshots are not progress', () => {
  const progress = replyTextProgress();
  expect(progress.snapshot('')).toBe(false);
  expect(progress.snapshot('{"text":"완료')).toBe(true);
  expect(progress.snapshot('{"text":"완료"}')).toBe(false);
  expect(progress.snapshot('{"text":"완료"}   \n')).toBe(false);
  expect(progress.delta(' \n\n ')).toBe(false);
  expect(progress.delta('"}]}')).toBe(false);
});
