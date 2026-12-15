import {
  firstJPEG,
  secondJPEG,
  openPhotoAnalysis,
  period,
  photoId,
} from '../testSupport/conversationPhotoAnalysisFixture';
import * as limits from '../conversationReviewLimits';

const at = (seconds: number) =>
  new Date(Date.parse(period.fromInclusive) + seconds * 1000).toISOString();
const bundle = [firstJPEG, secondJPEG, firstJPEG];
const budgets = {
  daily_report: limits.DAILY_SUMMARY_PHOTO_BUDGET,
  visit_questions: limits.VISIT_QUESTIONS_PHOTO_BUDGET,
  possibilities: limits.DISEASE_POSSIBILITY_PHOTO_BUDGET,
};

/** A bundle is one protected file, so a chosen bundle is read whole. Reading
 * stops once the image budget is spent, and only the budget is sent. */
test.each([
  ['visit_questions', 2, 4],
  ['possibilities', 2, 4],
  ['visit_questions', 3, 4],
  ['daily_report', 3, 6],
] as const)(
  '%s with %i three-image bundles reads only the bundles it sends from',
  async (kind, bundles, budget) => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      for (let i = 1; i <= bundles; i += 1)
        await f.add(String(i), bundle, 3, at(i));
      expect(
        await f.run({ target: { kind, mode: 'new' }, budget: budgets[kind] }),
      ).toBe(true);
      const reads = f.read.mock.calls.map(([id]) => id);
      // Visit and Disease choose newest first; Daily keeps attachment order.
      const expected =
        kind === 'daily_report'
          ? ['1', '2']
          : [String(bundles), String(bundles - 1)];
      expect(reads).toEqual(expected.map(photoId));
      const read = await Promise.all(
        f.read.mock.results.map(
          async result => ((await result.value) as string[]).length,
        ),
      );
      expect(read.reduce((sum, count) => sum + count, 0)).toBe(6);
      const sent = f.photo.startPhotoResponse.mock.calls.map(
        ([, , { directPhoto }]) =>
          'jpegBase64s' in directPhoto ? directPhoto.jpegBase64s.length : 1,
      );
      expect(sent.reduce((sum, count) => sum + count, 0)).toBe(budget);
      expect(budgets[kind].images).toBe(budget);
      if (bundles === 2)
        expect(f.publish.mock.calls[0]![1].omission).toMatch(
          /^사진 2장.*분량을 초과/,
        );
      // An older bundle past the budget is never opened.
      if (bundles === 3 && kind !== 'daily_report')
        expect(reads).not.toContain(photoId('1'));
    } finally {
      f.close();
    }
  },
);
