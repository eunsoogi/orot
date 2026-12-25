import { readMeal } from '@orot/storage';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../agent/execution/consentRevision';
import { conversationModelPhotoInput } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createInferenceConsentStorage } from '../../storage/inferenceConsentStorage';
import { runMealMenuRecognition } from '../mealMenuRecognition';
import { createMealMenuRecognitionConsent } from '../mealMenuRecognitionConsent';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  lookupFixture,
  lookupNow,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';

let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  finishConsentReset();
  f.close();
});
const accountA = {
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  recipient: 'Synthetic recipient',
};

test('a saved digest loses its authority even if the reset finishes before the read returns', async () => {
  const receipts = createInferenceConsentStorage(f.database);
  const consent = createMealMenuRecognitionConsent({
    receipts,
    digest: sha256,
  });
  const digest = (await consent.grant(accountA))!;
  const actualHas = receipts.has;
  jest.spyOn(receipts, 'has').mockImplementationOnce(async key => {
    const found = await actualHas(key);
    beginConsentReset();
    await receipts.clear();
    finishConsentReset();
    return found;
  });
  expect(await consent.digestState(digest)).toBe('missing');
  expect(await consent.grant(accountA)).toBe(digest);
  expect(await consent.digestState(digest)).toBe('granted');
});

test('a SQLite receipt read finishing after revocation cannot start the photo bridge', async () => {
  const receipts = createInferenceConsentStorage(f.database);
  const actualHas = receipts.has;
  let completeRead!: (found: boolean) => void;
  let releaseRead!: () => void;
  const readCompleted = new Promise<boolean>(resolve => {
    completeRead = resolve;
  });
  const release = new Promise<void>(resolve => {
    releaseRead = resolve;
  });
  jest
    .spyOn(receipts, 'has')
    .mockImplementationOnce(actualHas)
    .mockImplementationOnce(async digest => {
      // Hold delivery after the real SQLite transaction has read the receipt.
      const found = await actualHas(digest);
      completeRead(found);
      await release;
      return found;
    });
  const consent = createMealMenuRecognitionConsent({
    receipts,
    digest: sha256,
  });
  const { input, startPhotoResponse } = setupPhotoSend({
    modelId: 'gpt-6.2-sol',
  });
  const photoInput = conversationModelPhotoInput(input.selected);
  if (photoInput.status !== 'supported') throw new Error('Missing photo port');
  const target = recognitionTarget(photoInput);
  await f.addMeal('meal');
  await consent.grant(target);
  const run = () =>
    runMealMenuRecognition({
      mealIds: ['meal'],
      photoInput,
      consent,
      store: f.store,
      photos: f.photoSource,
      signal: new AbortController().signal,
      isCurrent: () => true,
      now: () => lookupNow,
    });
  const firstRun = run();
  try {
    expect(
      await Promise.race([
        readCompleted,
        firstRun.then(result => result.status),
      ]),
    ).toBe(true);
    expect((await readMeal(f.database, 'meal'))?.menuRecognition?.status).toBe(
      'running',
    );
    beginConsentReset();
    await receipts.clear();
    finishConsentReset();
    expect(await consent.has(target)).toBe(false);
    releaseRead();
    expect({
      result: await firstRun,
      photoCalls: startPhotoResponse.mock.calls.length,
      state: (await readMeal(f.database, 'meal'))?.menuRecognition,
    }).toEqual({
      result: { status: 'not_consented', outcomes: [] },
      photoCalls: 0,
      state: null,
    });

    await consent.grant(target);
    expect(await run()).toMatchObject({
      status: 'finished',
      outcomes: [{ status: 'found', added: 1 }],
    });
    expect(startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(
      (await readMeal(f.database, 'meal'))?.meal.menuItems.map(
        item => item.name,
      ),
    ).toEqual(['합성 사진 설명']);
  } finally {
    releaseRead();
    await firstRun;
  }
});

test('revocation at stream subscription stops native dispatch after the last receipt read', async () => {
  const receipts = createInferenceConsentStorage(f.database);
  const consent = createMealMenuRecognitionConsent({
    receipts,
    digest: sha256,
  });
  const onSubscribe = jest.fn(beginConsentReset);
  const { input, startPhotoResponse } = setupPhotoSend({
    modelId: 'gpt-6.2-sol',
    onSubscribe,
  });
  const photoInput = conversationModelPhotoInput(input.selected);
  if (photoInput.status !== 'supported') throw new Error('Missing photo port');
  await f.addMeal('meal');
  await consent.grant(recognitionTarget(photoInput));
  const result = await runMealMenuRecognition({
    mealIds: ['meal'],
    photoInput,
    consent,
    store: f.store,
    photos: f.photoSource,
    signal: new AbortController().signal,
    isCurrent: () => true,
    now: () => lookupNow,
  });
  expect(onSubscribe).toHaveBeenCalledTimes(1);
  expect(startPhotoResponse).not.toHaveBeenCalled();
  expect(result).toEqual({ status: 'not_consented', outcomes: [] });
  await receipts.clear();
  expect((await readMeal(f.database, 'meal'))?.menuRecognition).toBeNull();
});
