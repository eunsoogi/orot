import * as revisions from '../../../storage/protectedReadRevision';
import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  period,
  photoId,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import type { DailyReportSupplement } from '../dailyReportSupplement';
import {
  dailyReportPhotoBudget,
  runDailyReportWithSupplement,
} from '../dailyReportSupplementRun';

const day = {
  identity: { timeZone: period.timeZone },
  interval: {
    fromInclusive: period.fromInclusive,
    toExclusive: period.toExclusive,
  },
  generationCutoff: period.toExclusive,
  effectiveCutoff: period.toExclusive,
};
type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;

async function daily(f: Fixture) {
  const run = jest.fn(async (value?: DailyReportSupplement) => value);
  const supplement = await runDailyReportWithSupplement({
    selected: f.selected,
    day,
    includesSystemCalendar: false,
    signal: f.photo.controller.signal,
    run,
  });
  expect(run).toHaveBeenCalledTimes(1);
  return supplement;
}
// One image travels as jpegBase64, an ordered group as jpegBase64s.
const sentImages = (f: Fixture) =>
  f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) =>
    'jpegBase64s' in directPhoto
      ? directPhoto.jpegBase64s.map(decoded)
      : 'jpegBase64' in directPhoto
        ? [decoded(directPhoto.jpegBase64)]
        : [],
  );

test.each([
  [firstJPEG, '손등의 붉은 부위'],
  [secondJPEG, '팔의 푸른 자국'],
])(
  'a new daily report gets the sent JPEG bytes and an image-dependent, dated fact without a prompt',
  async (jpeg, observation) => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [jpeg]);
      const supplement = await daily(f);
      expect(sentImages(f)).toEqual([[decoded(jpeg)]]);
      expect(supplement?.facts).toEqual([
        {
          text: `대화 사진 · 첨부일 2026-12-07: ${observation}`,
          modelText: expect.stringContaining(observation),
          sourceReferences: [
            { source: 'conversation_image', recordId: `${photoId('1')}#1` },
          ],
        },
      ]);
      expect(supplement?.facts[0]?.modelText).toMatch(/검사일이 아님.*진단/);
      expect(supplement?.records[0]).toEqual({
        source: 'conversation_image',
        recordId: `${photoId('1')}#1`,
        revision: 'sent-jpeg-v1',
        occurrence: { startInclusive: period.fromInclusive },
        ingestedAt: period.fromInclusive,
      });
      expect(supplement?.notices).toEqual([]);
      expect(supplement?.includesMeals).toBe(false);
      expect(JSON.stringify(supplement)).not.toContain(jpeg.slice(0, 40));
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
      expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test.each(['text', 'direct', 'meal'] as const)(
  'without an image permission (%s) the report continues with a local notice and zero image dispatch',
  async mode => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve(mode);
      await f.add('1', [firstJPEG]);
      const supplement = await daily(f);
      expect(f.read).not.toHaveBeenCalled();
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(supplement?.facts).toEqual([]);
      expect(supplement?.notices.map(n => n.text)).toEqual([
        expect.stringMatching(/^사진 1장.*권한이 없음/),
      ]);
      expect(supplement?.notices[0]?.sourceReferences[0]?.source).toBe(
        'daily_notice',
      );
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('a missing file and the image budget only omit their own photos', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    // A reply holds at most three photos: 3 + 3 fill the budget of 6.
    const three = [firstJPEG, secondJPEG, firstJPEG];
    await f.add('1', three);
    await f.add('2', three);
    await f.add('3', [secondJPEG]);
    await f.add('4', undefined, 2);
    const supplement = await daily(f);
    expect(dailyReportPhotoBudget.images).toBe(6);
    expect(sentImages(f)).toEqual([three.map(decoded), three.map(decoded)]);
    expect(supplement?.facts).toHaveLength(dailyReportPhotoBudget.images);
    expect(supplement?.notices).toHaveLength(1);
    expect(supplement?.notices[0]?.text).toMatch(/^사진 3장/);
    expect(f.photo.input.confirm).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('nothing in the day sends no image and adds no supplement', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG], 1, period.toExclusive);
    await f.add('2', [firstJPEG]);
    await f.remove('2');
    expect(await daily(f)).toBeUndefined();
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('the Daily wrapper admits nutrition locally and retires its proof on a nutrients-only edit', async () => {
  const f = await openPhotoAnalysis();
  try {
    const id = 'synthetic-meal';
    const images = [
      photo(id, 0, hash('a'), { capturedAt: period.fromInclusive }),
    ];
    await insertMeal(
      f.archive,
      { ...mealWith(id, images), menuItems: [food()] },
      images,
    );
    await f.approve('text');
    const denied = await daily(f);
    expect(denied?.mealNutrition).toBeUndefined();
    expect(denied?.facts).toEqual([]);

    await f.approve('meal');
    const approved = await daily(f);
    expect(approved?.mealNutrition?.text).toContain('열량 300 kcal');
    expect(approved?.facts[0]?.modelText).not.toContain('300 kcal');
    expect(approved?.includesMeals).toBe(true);
    await expect(approved?.reprove()).resolves.toBe(true);
    await f.archive.execute(
      "UPDATE meal_entries SET payload_json = json_set(payload_json, '$.menuItems[0].nutrientsPerServing.energyKcal', 310) WHERE id = ?",
      [id],
    );
    await expect(approved?.reprove()).resolves.toBe(false);
  } finally {
    f.close();
  }
});

test.each(['none', 'contributed', 'omission'] as const)(
  'the same meal is independent only when Conversation photos contributed nothing (%s)',
  async photos => {
    const f = await openPhotoAnalysis();
    try {
      const id = 'synthetic-meal';
      const attached = [
        photo(id, 0, hash('a'), { capturedAt: period.fromInclusive }),
      ];
      await insertMeal(
        f.archive,
        { ...mealWith(id, attached), menuItems: [food()] },
        attached,
      );
      await f.approve('analysis', true);
      if (photos === 'contributed') await f.add('a', [firstJPEG]);
      if (photos === 'omission') await f.legacy('a');
      const outcome = await runDailyReportWithSupplement({
        selected: f.selected,
        day,
        includesSystemCalendar: false,
        signal: f.photo.controller.signal,
        run: async supplement => {
          expect(supplement?.mealNutrition?.text).toContain('열량 300 kcal');
          expect(await supplement?.reprove()).toBe(true);
          const photoWasUsed = supplement?.records.some(
            row => row.source === 'conversation_image',
          );
          expect(photoWasUsed).toBe(photos === 'contributed');
          expect(supplement?.notices.length ?? 0).toBe(
            photos === 'omission' ? 1 : 0,
          );
          // Model-free loss confined to the next Conversation archive receipt.
          // The same SQLite ownership, exact meal row and consent are untouched.
          const proof = jest
            .spyOn(revisions, 'captureIndependentReadRevision')
            .mockReturnValueOnce(undefined);
          try {
            return {
              admitted: await supplement?.reprove(),
              current: supplement?.current(),
            };
          } finally {
            proof.mockRestore();
          }
        },
      });
      expect(outcome).toEqual({
        admitted: photos === 'none',
        current: photos === 'none',
      });
    } finally {
      f.close();
    }
  },
);
