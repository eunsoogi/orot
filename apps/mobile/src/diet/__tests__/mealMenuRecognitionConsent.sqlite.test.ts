import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
} from '@orot/provider-openai';
import { directPhotoConsentScope } from '../../agent/execution/directPhotoConsentScope';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../agent/execution/consentRevision';
import { t } from '../../i18n';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { createAppleSelectionOption } from '../../providers/selection/options';
import {
  agreeToMealMenuAutoAnalysis,
  declineMealMenuAutoAnalysis,
  resolveMealMenuAutoAnalysis,
} from '../mealMenuAutoAnalysisSetting';
import { mealMenuRecognitionConsentScope } from '../mealMenuRecognitionConsent';
import { checkMealMenuRecognition } from '../mealMenuRecognitionGate';
import { consentPermissionKey } from '../../agent/execution/consentPermissionKey';
import {
  lookupFixture,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';
type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  finishConsentReset();
  f.close();
});
const accountA = {
  providerId: 'chatgpt-plan:a:gpt-6.2-sol',
  modelId: 'gpt-6.2-sol',
  recipient: t('nextVisit.recipient.chatgpt'),
};
const accountB = { ...accountA, providerId: 'chatgpt-plan:b:gpt-6.2-sol' };
const otherModel = {
  providerId: 'chatgpt-plan:a:gpt-6.2-astra',
  modelId: 'gpt-6.2-astra',
  recipient: accountA.recipient,
};
const resolve = (target = accountA) =>
  resolveMealMenuAutoAnalysis({ store: f.setting, consent: f.consent, target });
describe('consent scope', () => {
  test('is its own purpose and data category, separate from conversation photos', () => {
    expect(mealMenuRecognitionConsentScope.purpose).toBe(
      'meal_menu_recognition',
    );
    expect(mealMenuRecognitionConsentScope.dataCategories).toEqual([
      'meal_photo',
    ]);
    expect(mealMenuRecognitionConsentScope.purpose).not.toBe(
      directPhotoConsentScope.purpose,
    );
  });
  test('a receipt covers only the same account, model and recipient', async () => {
    expect(await f.consent.has(accountA)).toBe(false);
    expect(await f.consent.grant(accountA)).toMatch(/^[a-f0-9]{64}$/);
    expect(await f.consent.has(accountA)).toBe(true);
    expect(await f.consent.has(accountB)).toBe(false);
    expect(await f.consent.has(otherModel)).toBe(false);
    expect(await f.consent.has({ ...accountA, recipient: 'Other' })).toBe(
      false,
    );
  });
  test('nothing counts as agreed while a revocation is clearing receipts', async () => {
    await f.consent.grant(accountA);
    beginConsentReset();
    expect(await f.consent.has(accountA)).toBe(false);
    expect(await f.consent.grant(accountA)).toBeNull();
  });
});
describe('automatic analysis setting', () => {
  test('starts unasked, turns on with consent, and stays on for the same target', async () => {
    expect(await resolve()).toBe('unasked');
    expect(
      await agreeToMealMenuAutoAnalysis({
        store: f.setting,
        consent: f.consent,
        target: accountA,
      }),
    ).toBe(true);
    expect(await resolve()).toBe('on');
  });
  test('skipping the consent step turns it off without writing a receipt', async () => {
    await declineMealMenuAutoAnalysis(f.setting);
    expect(await resolve()).toBe('off');
    expect(f.receipts.digests.size).toBe(0);
  });
  test('a changed account or model asks again', async () => {
    await agreeToMealMenuAutoAnalysis({
      store: f.setting,
      consent: f.consent,
      target: accountA,
    });
    expect(await resolve(accountB)).toBe('unasked');
    expect(await resolve(otherModel)).toBe('unasked');
    expect(await resolve(accountA)).toBe('on');
  });
  test('revoked consent becomes off, not unasked, and stays off after a model change', async () => {
    await agreeToMealMenuAutoAnalysis({
      store: f.setting,
      consent: f.consent,
      target: accountA,
    });
    await f.receipts.clear();
    expect(await resolve()).toBe('off');
    expect(await f.setting.read()).toEqual({ state: 'off' });
    expect(await resolve(otherModel)).toBe('off');
  });
});
describe('check before the analysis screen', () => {
  const bridge: ChatGPTPlanNativeBridge = {
    startResponse: async () => {},
    startPhotoResponse: async () => {},
    cancelResponse: () => {},
    listModels: async () => [],
    subscribe: () => () => {},
  };
  function ready(
    slug: string,
    supportsDirectPhoto: boolean,
  ): Extract<SelectedAiResolution, { status: 'ready' }> {
    const provider = createChatGPTPlanProvider({
      bridge,
      issuedClientID: 'a',
      model: { slug, displayName: slug, supportsDirectPhoto },
    });
    return {
      status: 'ready',
      provider,
      modelId: slug,
      recipient: accountA.recipient,
      remoteProcessing: true,
      option: {
        provider,
        modelId: slug,
        displayName: slug,
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
      },
      selection: { providerId: provider.id, modelId: slug },
    };
  }
  const check = (
    selected: SelectedAiResolution,
    trigger: 'registration' | 'manual' = 'registration',
    isOffline?: () => Promise<boolean>,
  ) =>
    checkMealMenuRecognition({
      trigger,
      resolveSelected: async () => selected,
      setting: f.setting,
      consent: f.consent,
      isOffline,
    });

  test('follows the order: off, no model, no photo input, offline, consent', async () => {
    const photoModel = ready('gpt-6.2-sol', true);
    await declineMealMenuAutoAnalysis(f.setting);
    expect(await check({ status: 'selection-required' })).toEqual({
      status: 'disabled',
    });
    expect((await check(photoModel, 'manual')).status).toBe('consent_required');

    await f.setting.write({ state: 'on', grantedDigest: 'f'.repeat(64) });
    await f.receipts.save('f'.repeat(64), () => true);
    expect(await check({ status: 'selection-required' })).toEqual({
      status: 'unselected',
    });
    expect(await check(ready('gpt-6.2-sol', false))).toEqual({
      status: 'unsupported',
    });
    expect(await check(ready('some-text-model', true))).toEqual({
      status: 'unsupported',
    });
    expect(await check({ status: 'unavailable' })).toEqual({
      status: 'unavailable',
    });
    expect(
      await check({ ...photoModel, recipient: 'Wrong recipient' }),
    ).toEqual({
      status: 'unsupported',
    });
    expect(await check(photoModel, 'registration', async () => true)).toEqual({
      status: 'offline',
    });
    const asked = await check(photoModel);
    expect(asked.status).toBe('consent_required');
    expect(asked).toMatchObject({
      input: { providerId: 'chatgpt-plan:a:gpt-6.2-sol' },
    });
  });

  test('missing Apple on-device Diet transport is unavailable', async () => {
    const option = createAppleSelectionOption('available', 4096);
    const apple: SelectedAiResolution = {
      status: 'ready',
      option,
      provider: option.provider,
      modelId: option.modelId,
      selection: { providerId: option.provider.id, modelId: option.modelId },
      recipient: 'On device',
      remoteProcessing: false,
    };
    expect(await check(apple, 'manual')).toEqual({ status: 'unavailable' });
  });

  test('a conversation photo grant does not stand in for meal photo consent', async () => {
    const photoModel = ready('gpt-6.2-sol', true);
    // The conversation photo permission for the very same account, model and recipient.
    const conversationKey = consentPermissionKey({
      operationRunId: 'synthetic',
      ...accountA,
      remoteProcessing: true,
      consentScope: {
        ...directPhotoConsentScope,
        dataCategories: [...directPhotoConsentScope.dataCategories],
      },
      allowedScope: { sourceKinds: [] },
      payload: { messages: [] },
      signal: new AbortController().signal,
    })!;
    await f.receipts.save(await sha256(conversationKey), () => true);
    expect(f.receipts.digests.size).toBe(1);
    expect((await check(photoModel)).status).toBe('consent_required');
    const input = (await check(photoModel)) as Extract<
      Awaited<ReturnType<typeof check>>,
      { status: 'consent_required' }
    >;
    await agreeToMealMenuAutoAnalysis({
      store: f.setting,
      consent: f.consent,
      target: {
        providerId: input.input.providerId,
        modelId: input.input.modelId,
        recipient: accountA.recipient,
      },
    });
    expect((await check(photoModel)).status).toBe('ready');
  });
});
