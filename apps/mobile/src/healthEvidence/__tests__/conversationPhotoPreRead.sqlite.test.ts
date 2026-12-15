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

const sizes = (f: Awaited<ReturnType<typeof openPhotoAnalysis>>) =>
  Promise.all(
    f.read.mock.results.map(
      async result => ((await result.value) as string[]).length,
    ),
  );
const sentCount = (f: Awaited<ReturnType<typeof openPhotoAnalysis>>) =>
  f.photo.startPhotoResponse.mock.calls
    .map(([, , { directPhoto }]) =>
      'jpegBase64s' in directPhoto ? directPhoto.jpegBase64s.length : 1,
    )
    .reduce((sum, count) => sum + count, 0);

/** QA 1a895f8e: the first bundle read has a wrong stored count, so it is read,
 * found unusable and skipped. Reading must still stop at the decided cap
 * (budget plus a bundle minus one: Daily 8, Visit and Disease 6), never nine. */
test.each([
  ['visit_questions', 6],
  ['possibilities', 6],
  ['daily_report', 8],
] as const)(
  '%s keeps its local read within %i when a stored bundle count is wrong',
  async (kind, cap) => {
    expect(limits.photoReadCap(budgets[kind].images)).toBe(cap);
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      // Visit and Disease open the newest first; Daily opens the oldest first.
      const wrong = kind === 'daily_report' ? 1 : 4;
      for (let i = 1; i <= 4; i += 1)
        await f.add(String(i), bundle, i === wrong ? 2 : 3, at(i));
      expect(
        await f.run({ target: { kind, mode: 'new' }, budget: budgets[kind] }),
      ).toBe(true);
      const read = await sizes(f);
      expect(read).toEqual([3, 3]);
      expect(read.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(
        cap,
      );
      // Only the usable bundle is sent; the skipped and unopened ones are
      // reported, never replaced by an image past the cap.
      expect(sentCount(f)).toBe(3);
      expect(f.publish.mock.calls[0]![1].omission).toBeDefined();
    } finally {
      f.close();
    }
  },
);

/** A partly used bundle keeps its leading images and reports the rest as a
 * budget omission with the bundle's attachment date. */
test('a partly used bundle names its dropped images with their date', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', bundle, 3, at(1));
    await f.add('2', bundle, 3, at(2));
    await f.run({
      target: { kind: 'visit_questions', mode: 'new' },
      budget: budgets.visit_questions,
    });
    const sent = f.photo.startPhotoResponse.mock.calls.map(
      ([, , { directPhoto }]) =>
        'jpegBase64s' in directPhoto
          ? directPhoto.jpegBase64s
          : [directPhoto.jpegBase64],
    );
    // The older bundle is used in part, from the front of its own order.
    expect(sent[0]).toEqual(bundle.slice(0, 1));
    expect(f.publish.mock.calls[0]![1].omission).toMatch(
      /^사진 2장\(첨부 날짜 \d{4}-\d{2}-\d{2}\)을 반영하지 못했어요\. 분석할 수 있는 분량을 초과함$/,
    );
  } finally {
    f.close();
  }
});
