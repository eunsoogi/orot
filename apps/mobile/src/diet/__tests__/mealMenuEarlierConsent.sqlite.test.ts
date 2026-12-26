import {
  createMealMenuRecognitionConsent,
  mealMenuRecognitionConsentScope,
} from '../mealMenuRecognitionConsent';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import {
  cleanJpeg,
  consentTo,
  lookupFixture,
  sha256,
  storeSwitchWithConsent,
} from '../testSupport/mealMenuRecognitionTestSupport';
import {
  mealPhotoAdapters,
  type MealPhotoAdapter,
} from '../testSupport/mealPhotoAdapters';

/**
 * A person who agreed to "at most three photos" has not agreed to every photo: until the
 * new text is accepted in the model settings, no photo of a meal leaves the device.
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

function portsWith(adapter: MealPhotoAdapter) {
  return createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: f.setting,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
}

/** Stores the agreement and the switch exactly as the earlier text did. */
async function agreedEarlier(adapter: MealPhotoAdapter) {
  const gate = await portsWith(adapter).check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  const digest = await consentTo(
    createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: {
        ...mealMenuRecognitionConsentScope,
        policyVersion: 'clean-meal-photos-names-only-v1',
      } as never,
    }),
    { ...gate.input, destination: 'remote' },
  );
  await storeSwitchWithConsent(f, digest);
  return gate.input;
}

async function send(ports: ReturnType<typeof portsWith>) {
  const gate = await ports.check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  return ports.run({
    mealIds: ['meal'],
    photoInput: gate.input,
    signal: new AbortController().signal,
  });
}

const allPhotosInOrder = (adapter: MealPhotoAdapter) => {
  const photos = adapter.submitted().map(request => request.photos);
  expect(photos.map(group => group.length)).toEqual([3, 3, 1]);
  expect(photos.flat()).toEqual(
    Array.from({ length: 7 }, (_, index) => cleanJpeg(index)),
  );
};

const names = Object.keys(mealPhotoAdapters);
const staysOnDevice = (name: string) => name === 'Apple on-device';

describe.each(names.filter(name => !staysOnDevice(name)))(
  'earlier agreement, %s',
  name => {
    let adapter: MealPhotoAdapter;
    let ports: ReturnType<typeof portsWith>;
    let input: Awaited<ReturnType<typeof agreedEarlier>>;
    beforeEach(async () => {
      adapter = mealPhotoAdapters[name]!();
      await f.addMeal('meal', { photos: 7 });
      input = await agreedEarlier(adapter);
      ports = portsWith(adapter);
    });

    test('sends nothing until the new consent, then every photo in order', async () => {
      expect((await ports.check('registration')).status).toBe(
        'consent_required',
      );
      expect(await ports.automatic()).toBe(true);
      expect((await send(ports)).status).toBe('not_consented');
      expect(adapter.submitted()).toEqual([]);

      expect(await consentTo(f.consent, input)).not.toBeNull();
      expect((await ports.check('registration')).status).toBe('ready');
      expect((await send(ports)).outcomes).toMatchObject([
        { status: 'found', photoCount: 7, usedCount: 7 },
      ]);
      allPhotosInOrder(adapter);
    });

    test('switched off: registration stays silent, the button still needs the consent', async () => {
      await ports.setAutomatic(false);
      expect(await ports.check('registration')).toEqual({ status: 'disabled' });
      expect(await ports.automatic()).toBe(false);
      expect((await ports.check('manual')).status).toBe('consent_required');
      expect((await send(ports)).status).toBe('not_consented');
      expect(adapter.submitted()).toEqual([]);
    });

    test('withdrawn: turns off, sends nothing, and a later consent does not turn it on', async () => {
      await f.receipts.clear();
      expect(await ports.check('registration')).toEqual({ status: 'disabled' });
      expect(await f.setting.read()).toEqual({ state: 'off' });
      expect((await send(ports)).status).toBe('not_consented');
      expect(adapter.submitted()).toEqual([]);

      await consentTo(f.consent, input);
      expect(await ports.check('registration')).toEqual({ status: 'disabled' });
      expect((await ports.check('manual')).status).toBe('ready');
    });
  },
);

test.each(names.filter(staysOnDevice))(
  'photos that stay on the device need no new agreement, %s',
  async name => {
    const adapter = mealPhotoAdapters[name]!();
    await f.addMeal('meal', { photos: 7 });
    await agreedEarlier(adapter);
    const ports = portsWith(adapter);
    expect((await ports.check('registration')).status).toBe('ready');
    await send(ports);
    allPhotosInOrder(adapter);
  },
);
