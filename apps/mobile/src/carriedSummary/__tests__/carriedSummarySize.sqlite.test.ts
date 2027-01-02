import '../../../test-support/mocks/conversationExecution';
import { formatDateTime } from '../../i18n';
import {
  estimatedMessagesTokens,
  estimatedTextTokens,
} from '@orot/agent-runtime';
import {
  later,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';
import { carriedSummarySizes } from '../summarySize';

type Turn = { q: [string, string]; answer: string };
const large = 1_000_000;
const small = 4096;
const places = [
  ['on-device', false],
  ['private cloud compute', true],
  ['remote', true],
] as const;
const sentence = (n: number, length = 60) =>
  `${n}번째 문장${'가'.repeat(length)}입니다.`;

async function talk(f: CarriedSummaryHarness, count: number, length: number) {
  for (let n = 1; n <= count; n++)
    await f.turn(`turn-${n}`, later(n), { answer: sentence(n, length) });
}
/** The turns of the last input, by number: whole and newest first. */
function turnsRead(f: CarriedSummaryHarness) {
  const turns: Turn[] = f.input().turns;
  return turns.map(({ q: [at, question], answer }) => {
    const n = Number(question.split('-')[1]);
    expect(at).toBe(formatDateTime(new Date(later(n))));
    expect(answer).toContain(`${n}번째 문장`);
    expect(answer).toMatch(/입니다\.$/u);
    return n;
  });
}
const conversationTokens = (f: CarriedSummaryHarness) =>
  f
    .input()
    .turns.reduce(
      (sum: number, turn: Turn) =>
        sum + estimatedTextTokens(JSON.stringify(turn)),
      0,
    );

test('the declared window is all that changes a size', () => {
  expect(carriedSummarySizes({ contextWindowTokens: large })).toMatchObject({
    summaryTokens: 3000,
    conversationTokens: 32_000,
  });
  expect(carriedSummarySizes({ contextWindowTokens: small })).toMatchObject({
    summaryTokens: 400,
    conversationTokens: 2048,
    inputTokens: small - 1024 - 256,
  });
  expect(carriedSummarySizes({})).toMatchObject({
    summaryTokens: 3000,
    conversationTokens: 32_000,
  });
});

describe.each(places)('%s', (_place, remote) => {
  test.each([
    [large, 3000],
    [small, 400],
  ])(
    'window %i: an answer that is too long loses whole claims from its end',
    (contextWindowTokens, limit) =>
      withCarriedSummary({ remote, contextWindowTokens }, async f => {
        const claims = Array.from({ length: 60 }, (_, n) => sentence(n));
        f.respond(() => summaryAnswer(...claims));
        await f.possibility();
        await settle();
        const kept = (await f.summary())!;
        expect(kept).toEqual(claims.slice(0, kept.length));
        const size = (count: number) =>
          estimatedTextTokens(summaryAnswer(...claims.slice(0, count)));
        expect(size(kept.length)).toBeLessThanOrEqual(limit);
        expect(size(kept.length + 1)).toBeGreaterThan(limit);
      }),
  );

  test('a large window reads whole turns, newest first, up to the bound', () =>
    withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
      await f.earlierSummary();
      await talk(f, 14, 900);
      // One minute later than every turn, so the report is the newest.
      await f.possibility('possibility', later(30));
      await settle();
      const read = turnsRead(f);
      expect(read.at(-1)).toBe(14);
      expect(read[0]).toBeGreaterThan(1);
      expect(read).toEqual(
        Array.from({ length: read.length }, (_, i) => read[0]! + i),
      );
      const used = conversationTokens(f);
      expect(used).toBeLessThanOrEqual(32_000);
      expect(used * (1 + 1 / read.length)).toBeGreaterThan(32_000);
      // What did not fit is skipped for good.
      await f.pattern('pattern', later(31));
      await settle();
      expect(f.input().turns).toEqual([]);
    }));

  test('a window of 4,096 shortens the report by whole statements and reads what fits', () =>
    withCarriedSummary({ remote, contextWindowTokens: small }, async f => {
      await f.earlierSummary();
      await talk(f, 3, 20);
      const source = await f.source();
      const statements = Array.from({ length: 30 }, (_, n) => sentence(n));
      await f.turn('long-report', later(10), {
        answer: statements.join('\n'),
        entryIntent: 'possibilities',
        sources: [source],
        citations: [source.reference],
      });
      await settle();
      expect(f.requests).toHaveLength(1);
      const [report] = f.input().reports;
      expect(report.claims.length).toBeGreaterThan(0);
      expect(report.claims.length).toBeLessThan(30);
      expect(report.claims).toEqual(statements.slice(0, report.claims.length));
      expect(turnsRead(f)).toEqual([]);
      expect(
        estimatedMessagesTokens(f.requests[0]!.messages),
      ).toBeLessThanOrEqual(small - 1024 - 256);
      // A short report leaves room for the newest whole turns.
      for (let n = 30; n < 40; n++)
        await f.turn(`turn-${n}`, later(n), { answer: sentence(n, 20) });
      await f.possibility('short-report', later(40));
      await settle();
      const read = turnsRead(f);
      expect(read.at(-1)).toBe(39);
      expect(conversationTokens(f)).toBeLessThanOrEqual(2048);
    }));

  test('the first summary and one after a removal also read earlier reports', () =>
    withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
      // Saved before anything watched reports: no request, but readable.
      f.leaveApp();
      await f.daily();
      await f.turn('turn-1', later(1), { answer: sentence(1) });
      await f.pattern('earlier-pattern', later(2));
      await f.database.execute('DELETE FROM carried_summary_sources');
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(0);
      await f.possibility('newest', later(20));
      await settle();
      const kinds = () =>
        f
          .input()
          .reports.map((report: { kind: string | [string, string] }) =>
            Array.isArray(report.kind) ? report.kind[0] : report.kind,
          )
          .sort();
      const all = ['daily_summary', 'disease_possibility', 'health_pattern'];
      expect(kinds()).toEqual(all);
      expect(turnsRead(f)).toEqual([1]);
      // With a summary before it, earlier reports are not read again.
      await f.visitQuestions('questions', later(21));
      await settle();
      expect(kinds()).toEqual(['visit_questions']);
      await f.database.execute(
        "DELETE FROM conversation_artifacts WHERE id = 'questions'",
      );
      expect(await f.summary()).toBeUndefined();
      await f.recap();
      await settle();
      expect(f.input()).not.toHaveProperty('previousSummary');
      expect(kinds()).toEqual([...all, 'recording_recap']);
      expect(turnsRead(f)).toEqual([1]);
      expect(f.requests).toHaveLength(3);
    }));
});
