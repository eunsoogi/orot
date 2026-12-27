import '../../../../test-support/mocks/deviceKeychain';
import { deferred } from '../../../../test-support/deferred';
import { readMeal } from '@orot/storage';
import { runMealMenuRecognition } from '../../../diet/mealMenuRecognition';
import {
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from '../../../diet/mealMenuRecognitionConsent';
import { lookupNow } from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import {
  answerResponsesPhoto,
  keychainRead as read,
  keychainWrite as write,
  menuResponsesRecord as old,
  menuResponsesTarget as target,
  mountMenuResponses,
} from '../testSupport/mountedMenuResponses';

test('stale display catalog plus saved model cannot offer inference when the key is withheld', async () => {
  const { fixture, bridge, check } = await mountMenuResponses(false);
  try {
    expect(await check()).toEqual({ status: 'unavailable' });
    expect(bridge.start).not.toHaveBeenCalled();
    expect((await readMeal(fixture.database, 'a'))?.meal.menuItems).toEqual([]);
  } finally {
    fixture.close();
  }
});

test('Day grant is not a Menu grant; an exact selected Menu keeps a pending key rotation away from native start', async () => {
  const { fixture, bridge, model, consent, check } =
    await mountMenuResponses(true);
  const releaseCredential = deferred();
  const releaseWriter = deferred();
  const keyEntered = deferred();
  const writerEntered = deferred();
  let replacement: Promise<void> | undefined;
  let pending: ReturnType<typeof runMealMenuRecognition> | undefined;
  const method = voiceSettingsStore.responsesCredentials;
  const access = jest.spyOn(voiceSettingsStore, 'responsesCredentials');
  try {
    const day = localMealMenuRecognitionConsent(dayPhotoScope);
    expect(await day.grant(target)).toMatch(/^[a-f0-9]{64}$/);
    expect((await check()).status).toBe('consent_required');
    expect(access).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();

    expect(await consent.grant(target)).toMatch(/^[a-f0-9]{64}$/);
    const gate = await check();
    if (gate.status !== 'ready') throw new Error(gate.status);
    access.mockImplementationOnce((revision, signal) => {
      read.mockImplementationOnce(async () => {
        keyEntered.resolve();
        await releaseCredential.promise;
        return {
          username: 'voice-settings',
          password: JSON.stringify(old),
        } as never;
      });
      return method(revision, signal);
    });
    pending = runMealMenuRecognition({
      mealIds: ['a'],
      photoInput: gate.input,
      consent,
      photos: fixture.photoSource,
      isCurrent: model.current,
      signal: new AbortController().signal,
      now: () => lookupNow,
      store: fixture.store,
    });
    await Promise.race([
      keyEntered.promise,
      pending.then(() => {
        throw new Error('before key');
      }),
    ]);
    const baseWrite = write.getMockImplementation()!;
    write.mockImplementationOnce(async (...args) => {
      writerEntered.resolve();
      await releaseWriter.promise;
      return baseWrite(...args);
    });
    replacement = voiceSettingsStore.setAccountKey(old.apiKey);
    await writerEntered.promise;
    releaseCredential.resolve();
    await pending;
    expect(bridge.start).not.toHaveBeenCalled();
    expect((await readMeal(fixture.database, 'a'))?.meal.menuItems).toEqual([]);
    releaseWriter.resolve();
    await replacement;
    expect(await consent.has(target)).toBe(false);
  } finally {
    releaseCredential.resolve();
    releaseWriter.resolve();
    await Promise.allSettled([replacement, pending]);
    access.mockRestore();
    fixture.close();
  }
});

test('the exact Menu grant permits just one native start and then one local result', async () => {
  const { fixture, bridge, model, consent, check } =
    await mountMenuResponses(true);
  let pending: ReturnType<typeof runMealMenuRecognition> | undefined;
  const controller = new AbortController();
  try {
    await consent.grant(target);
    const gate = await check();
    if (gate.status !== 'ready') throw new Error(gate.status);
    const entered = deferred<string>();
    bridge.start.mockImplementation((id: string) => entered.resolve(id));
    pending = runMealMenuRecognition({
      mealIds: ['a'],
      photoInput: gate.input,
      consent,
      photos: fixture.photoSource,
      isCurrent: model.current,
      signal: controller.signal,
      now: () => lookupNow,
      store: fixture.store,
    });
    const id = await Promise.race([
      entered.promise,
      pending.then(() => {
        throw new Error('before native');
      }),
    ]);
    expect(bridge.start).toHaveBeenCalledTimes(1);
    expect(bridge.start.mock.calls[0]?.[1]).toBe(
      'https://api.openai.com/v1/responses',
    );
    answerResponsesPhoto(id, '된장국');
    await expect(pending).resolves.toMatchObject({
      status: 'finished',
      outcomes: [{ mealId: 'a', status: 'found', added: 1 }],
    });
    expect(
      (await readMeal(fixture.database, 'a'))?.meal.menuItems.map(x => x.name),
    ).toEqual(['된장국']);
  } finally {
    controller.abort();
    await Promise.allSettled([pending]);
    fixture.close();
  }
});
