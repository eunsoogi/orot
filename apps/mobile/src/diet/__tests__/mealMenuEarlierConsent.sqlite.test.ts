import {
  createMealMenuRecognitionConsent,
  mealMenuRecognitionConsentScope,
} from '../mealMenuRecognitionConsent';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import {
  cleanJpeg,
  lookupFixture,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';
import {
  mealPhotoAdapters,
  type MealPhotoAdapter,
} from '../testSupport/mealPhotoAdapters';

/**
 * A person who agreed to "at most three photos" has not agreed to every photo: until the
 * new text is accepted, no photo of a meal reaches any transport.
 */
let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
  let next = 0;
  f.photoSource.cleanPhotos.mockImplementation(async ids =>
    ids.map(() => cleanJpeg(next++)),
  );
});
afterEach(() => f.close());

function portsWith(adapter: MealPhotoAdapter, consent = f.consent) {
  return createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: f.setting,
    consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
}

/** Stores the agreement and the switch exactly as the earlier text did. */
async function agreedEarlier(adapter: MealPhotoAdapter) {
  const earlier = portsWith(
    adapter,
    createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: {
        ...mealMenuRecognitionConsentScope,
        policyVersion: 'clean-meal-photos-names-only-v1',
      } as never,
    }),
  );
  const gate = await earlier.check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  expect(await earlier.agree(gate.input)).toBe(true);
  expect(await earlier.automatic()).toBe(true);
}

async function asked(adapter: MealPhotoAdapter) {
  const ports = portsWith(adapter);
  const gate = await ports.check('registration');
  if (gate.status !== 'consent_required') throw new Error(gate.status);
  const send = () =>
    ports.run({
      mealIds: ['meal'],
      photoInput: gate.input,
      signal: new AbortController().signal,
    });
  return { ports, input: gate.input, send };
}

describe.each(Object.keys(mealPhotoAdapters))('earlier agreement, %s', name => {
  let adapter: MealPhotoAdapter;
  beforeEach(async () => {
    adapter = mealPhotoAdapters[name]!();
    await f.addMeal('meal', { photos: 7 });
    await agreedEarlier(adapter);
  });

  test('asks once, sends nothing before, then sends all photos in order', async () => {
    const { ports, input, send } = await asked(adapter);
    expect((await send()).status).toBe('not_consented');
    expect(adapter.submitted()).toEqual([]);

    expect(await ports.agree(input)).toBe(true);
    expect((await ports.check('registration')).status).toBe('ready');
    expect((await send()).outcomes).toMatchObject([
      { status: 'found', photoCount: 7, usedCount: 7 },
    ]);
    const photos = adapter.submitted().map(request => request.photos);
    expect(photos.map(group => group.length)).toEqual([3, 3, 1]);
    expect(photos.flat()).toEqual(
      Array.from({ length: 7 }, (_, index) => cleanJpeg(index)),
    );
  });

  test('declined or switched off: never asked at registration, asked by the button', async () => {
    const { ports, send } = await asked(adapter);
    // The consent step and the Settings switch share this one write.
    await ports.decline();
    expect(await ports.check('registration')).toEqual({ status: 'disabled' });
    expect(await ports.automatic()).toBe(false);
    expect((await ports.check('manual')).status).toBe('consent_required');
    expect((await send()).status).toBe('not_consented');
    expect(adapter.submitted()).toEqual([]);
  });

  test('withdrawn: turns off without a question and sends nothing', async () => {
    const { ports, send } = await asked(adapter);
    await f.receipts.clear();
    expect(await ports.check('registration')).toEqual({ status: 'disabled' });
    expect(await f.setting.read()).toEqual({ state: 'off' });
    expect((await send()).status).toBe('not_consented');
    expect(adapter.submitted()).toEqual([]);
  });
});
