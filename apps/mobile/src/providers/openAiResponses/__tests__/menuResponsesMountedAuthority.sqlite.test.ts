import '../../../../test-support/mocks/deviceKeychain';
import { deferred } from '../../../../test-support/deferred';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { getGenericPassword, setGenericPassword } from 'react-native-keychain';
import { readMeal } from '@orot/storage';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
} from '../../../diet/mealMenuClassificationModel';
import { runMealMenuRecognition } from '../../../diet/mealMenuRecognition';
import { checkMealMenuRecognition } from '../../../diet/mealMenuRecognitionGate';
import {
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from '../../../diet/mealMenuRecognitionConsent';
import {
  lookupFixture,
  lookupNow,
  sha256,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import {
  deliverPacket,
  observeBridge,
} from '../../apiKey/testSupport/httpStreamBridge';
const selection = {
  providerId: 'openai-api-responses',
  modelId: 'gpt-6.2-sol',
};
const target = { ...selection, recipient: 'OpenAI API' };
const voiceRecord = 'com.orot.mobile.voice-settings.v1';
const old = {
  mode: 'local',
  model: 'apple-system-speech',
  apiKey: 'synthetic-key',
  credentialEpoch: '1'.repeat(64),
};
const cache = voiceRecord + '.meal-menu-model-catalog.v1';
const fingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const read = jest.mocked(getGenericPassword);
const write = jest.mocked(setGenericPassword);
let mockReceipts: Awaited<ReturnType<typeof lookupFixture>>['receipts'];
jest.mock('../../../storage/inferenceConsentStorage', () => ({
  inferenceConsentReceipts: {
    has: (digest: string) => mockReceipts.has(digest),
    save: (digest: string, current: () => boolean) =>
      mockReceipts.save(digest, current),
  },
}));
async function mount(connected: boolean) {
  const bridge = observeBridge();
  fingerprint({ sha256 });
  const fixture = await lookupFixture();
  mockReceipts = fixture.receipts;
  const values = new Map<string, { username: string; password: string }>([
    [
      cache,
      {
        username: 'voice-model-catalog-display',
        password: JSON.stringify({
          version: 1,
          epoch: old.credentialEpoch,
          ids: [selection.modelId, 'gpt-live-1.1'],
        }),
      },
    ],
  ]);
  if (connected)
    values.set(voiceRecord, {
      username: 'voice-settings',
      password: JSON.stringify(old),
    });
  read.mockImplementation(
    async ({ service } = {}) => (values.get(service ?? '') as never) || false,
  );
  write.mockImplementation(async (username, password, { service } = {}) => {
    values.set(service ?? '', { username, password });
    return {} as never;
  });
  await mealMenuClassificationModelStore.save(selection);
  await fixture.addMeal('a');
  const model = captureMealMenuModel();
  const consent = localMealMenuRecognitionConsent();
  return {
    fixture,
    bridge,
    model,
    consent,
    check: () =>
      checkMealMenuRecognition({
        resolveSelected: model.resolveSelected,
        trigger: 'manual',
        setting: fixture.setting,
        consent,
      }),
  };
}

test('stale display catalog plus saved model cannot offer inference when the key is withheld', async () => {
  const { fixture, bridge, check } = await mount(false);
  try {
    expect(await check()).toEqual({ status: 'unavailable' });
    expect(bridge.start).not.toHaveBeenCalled();
    expect((await readMeal(fixture.database, 'a'))?.meal.menuItems).toEqual([]);
  } finally {
    fixture.close();
  }
});

test('Day grant is not a Menu grant; an exact selected Menu keeps a pending key rotation away from native start', async () => {
  const { fixture, bridge, model, consent, check } = await mount(true);
  const releaseCredential = deferred();
  const releaseWriter = deferred();
  const keyEntered = deferred();
  const writerEntered = deferred();
  let replacement: Promise<void> | undefined;
  let pending: ReturnType<typeof runMealMenuRecognition> | undefined;
  const method = voiceSettingsStore.menuResponsesCredentials;
  const access = jest.spyOn(voiceSettingsStore, 'menuResponsesCredentials');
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
  const { fixture, bridge, model, consent, check } = await mount(true);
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
    deliverPacket(id, { type: 'open' });
    const line = (value: unknown) => 'data: ' + JSON.stringify(value);
    deliverPacket(id, {
      type: 'lines',
      lines: [
        line({ type: 'response.created', response: { id: 'resp_synthetic' } }),
        '',
        line({
          type: 'response.completed',
          response: {
            id: 'resp_synthetic',
            model: selection.modelId,
            status: 'completed',
            output: [
              {
                type: 'message',
                status: 'completed',
                role: 'assistant',
                content: [{ type: 'output_text', text: '된장국' }],
              },
            ],
          },
        }),
        '',
      ],
    });
    deliverPacket(id, { type: 'end' });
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
