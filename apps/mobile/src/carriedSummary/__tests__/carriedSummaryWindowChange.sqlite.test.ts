import '../../../test-support/mocks/conversationExecution';
import { estimatedTextTokens } from '@orot/agent-runtime';
import { nativeLikeTokenCounter } from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import {
  publishCarriedSummary,
  readPendingCarriedReports,
} from '../../storage/carriedSummaryStore';
import {
  later,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const large = 1_000_000;
const small = 4096;
const sentence = (n: number) =>
  `${n}번째로 이어지는 요약 문장이고 조금 길게 적었습니다.`;

/** The most sentences that a large window may store. */
function fullSummary() {
  const claims = [sentence(0)];
  while (
    estimatedTextTokens(summaryAnswer(...claims, sentence(claims.length))) <=
    3000
  )
    claims.push(sentence(claims.length));
  return claims;
}

/** A model with a large window writes a full summary of one turn and one report. */
async function writeFullSummary(f: CarriedSummaryHarness) {
  const claims = fullSummary();
  await f.turn('turn-old', later(1));
  f.respond(() => summaryAnswer(...claims));
  await f.possibility('first-report', later(2));
  await settle();
  expect(await f.summary()).toEqual(claims);
  f.respond(() => summaryAnswer('새 요약 문장입니다.'));
  return claims;
}

describe.each([
  ['on-device', false],
  ['private cloud compute', true],
  ['remote', true],
] as const)('%s', (_place, remote) => {
  test.each([small, 8192])(
    'after a change from a large window to %i every report still sends one request',
    contextWindowTokens =>
      withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
        const claims = await writeFullSummary(f);
        f.select({ remote, contextWindowTokens });
        await f.daily();
        await settle();
        expect(f.requests).toHaveLength(2);
        // The leading whole claims, as many as the current size allows.
        const read: string[] = f.input().previousSummary;
        expect(read).toEqual(claims.slice(0, read.length));
        expect(read.length).toBeGreaterThan(0);
        expect(read.length).toBeLessThan(claims.length);
        expect(f.input().reports[0].claims.length).toBeGreaterThan(0);
        expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
        await f.possibility('later-report', later(20));
        await settle();
        await f.pattern('pattern', later(30));
        await settle();
        expect(f.requests).toHaveLength(4);
        expect(await readPendingCarriedReports(f.database)).toEqual([]);
      }),
  );

  test('the sources behind claims that were left out still remove the summary', () =>
    withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
      await writeFullSummary(f);
      f.select({ remote, contextWindowTokens: small });
      f.respond(() => summaryAnswer('Zaubernuss 요약입니다.'));
      await f.daily();
      await settle();
      expect(await f.summary()).toEqual(['Zaubernuss 요약입니다.']);
      await f.database.execute(
        "DELETE FROM conversation_artifacts WHERE id = 'turn-old'",
      );
      expect(f.inFile('Zaubernuss')).toBe(false);
      expect(await f.summary()).toBeUndefined();
    }));

  test('a first claim that is too long alone is left out, and earlier material is read instead', () =>
    withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
      await f.turn('turn-old', later(1));
      const published = await publishCarriedSummary(f.database, {
        claims: [`${'가'.repeat(300)}입니다.`],
        cutoff: { createdAt: later(1), id: 'turn-old' },
        sources: [
          { kind: 'turn', id: 'turn-old', revision: '', sessionId: 'session' },
        ],
        settled: [],
        createdAt: later(1),
      });
      expect(published).toBe(true);
      f.select({ remote, contextWindowTokens: small });
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(f.input()).not.toHaveProperty('previousSummary');
      expect(JSON.stringify(f.input().turns)).toContain('turn-old');
      expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
    }));

  test.each([
    ['counts', true],
    ['fails to count', false],
  ])('an adapter that %s tokens itself reads the same claims', (_name, works) =>
    withCarriedSummary({ remote, contextWindowTokens: large }, async f => {
      const claims = await writeFullSummary(f);
      const contextTokenCounter = nativeLikeTokenCounter();
      if (!works)
        contextTokenCounter.countPieces.mockRejectedValue(
          new Error('Synthetic counting failure.'),
        );
      Object.assign(f.provider, { contextTokenCounter });
      f.select({ remote, contextWindowTokens: small });
      await f.daily();
      await settle();
      expect(contextTokenCounter.countPieces).toHaveBeenCalled();
      expect(f.requests).toHaveLength(2);
      const read: string[] = f.input().previousSummary;
      expect(read).toEqual(claims.slice(0, read.length));
      expect(estimatedTextTokens(summaryAnswer(...read))).toBeLessThanOrEqual(
        400,
      );
    }),
  );
});
