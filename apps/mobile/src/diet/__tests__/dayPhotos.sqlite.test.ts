import { recordMealPhotoExclusions } from '@orot/storage';
import { classifyDay } from '../classifyDayPhotos';
import { filterDay } from '../dayPhotoLibrary';
import {
  dayPhotoScope,
  createMealMenuRecognitionConsent,
} from '../mealMenuRecognitionConsent';
import {
  lookupFixture,
  cleanJpeg,
  sha256,
  fakePhotoInput,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { hashOf } from '../testSupport/dietTestSupport';

const photos = ['a', 'b', 'c', 'd'].map((assetLocalId, index) => ({
  assetLocalId,
  contentHash: hashOf(assetLocalId),
  assetAt: lookupNow,
  jpeg: cleanJpeg(index),
}));
test('registered, copied and declined photos stay out before sending', async () => {
  const f = await lookupFixture();
  try {
    const meal = await f.addMeal('meal-a');
    await recordMealPhotoExclusions(
      f.database,
      [
        {
          assetLocalId: 'b',
          contentHash: hashOf('c'),
          localDate: '2026-12-07',
        },
      ],
      lookupNow,
    );
    const candidates = [
      ...photos,
      photos[0]!,
      { ...photos[3]!, contentHash: meal.photos[0]!.contentHash },
    ];
    expect(await filterDay(candidates, false, async () => f.database)).toEqual({
      fresh: [photos[0], photos[3]],
      skipped: 2,
      registered: 2,
    });
    expect(
      (await filterDay(candidates, true, async () => f.database)).fresh,
    ).toEqual(photos);
  } finally {
    f.close();
  }
});
test('menu grants cannot send day photos, cancellation keeps only returned results', async () => {
  const f = await lookupFixture();
  try {
    const { input, send } = fakePhotoInput(() => ({
      status: 'text',
      text: '["food","other","unsure"]',
    }));
    const consent = createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: dayPhotoScope,
    });
    const job = new AbortController();
    const run = () =>
      classifyDay(
        photos,
        input,
        job.signal,
        () => job.abort(),
        async () => input,
        consent,
        undefined,
        1,
      );
    await f.consent.grant(input);
    expect((await run()).results.size).toBe(0);
    expect(send).not.toHaveBeenCalled();
    await consent.grant(input);
    const result = await run();
    expect([...result.results.values()]).toEqual(['food', 'other', 'unsure']);
    expect(result.reason).toBe('cancelled');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].jpegBase64s).toEqual(
      photos.slice(0, 3).map(p => p.jpeg),
    );
  } finally {
    f.close();
  }
});

test('a revoked receipt or a different model cannot send the next batch', async () => {
  const f = await lookupFixture();
  try {
    const consent = createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: dayPhotoScope,
    });
    const { input, send } = fakePhotoInput(() => ({
      status: 'text',
      text: '["food","other","food"]',
    }));
    await consent.grant(input);
    const signal = new AbortController().signal;
    const changed = await classifyDay(
      photos,
      input,
      signal,
      jest.fn(),
      async () => ({ ...input, modelId: 'changed' }),
      consent,
    );
    expect(changed.reason).toBe('unavailable');
    expect(send).not.toHaveBeenCalled();
    const partial = await classifyDay(
      photos,
      input,
      signal,
      () => f.receipts.digests.clear(),
      async () => input,
      consent,
      undefined,
      1,
    );
    expect(partial.results.size).toBe(3);
    expect(partial.reason).toBe('unavailable');
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});
