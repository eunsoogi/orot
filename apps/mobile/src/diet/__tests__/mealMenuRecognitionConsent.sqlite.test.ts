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
import { isMealMenuAutoAnalysisOn } from '../mealMenuAutoAnalysisSetting';
import { mealMenuRecognitionConsentScope } from '../mealMenuRecognitionConsent';
import { checkMealMenuRecognition } from '../mealMenuRecognitionGate';
import { consentPermissionKey } from '../../agent/execution/consentPermissionKey';
import {
  consentTo,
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
const automatic = () =>
  isMealMenuAutoAnalysisOn({ store: f.setting, consent: f.consent });
/** The row that agreeing on the former consent screen wrote. */
const storedOn = (digest: string) =>
  f.database.execute(
    "INSERT INTO meal_menu_auto_analysis (singleton, state, granted_digest) VALUES (1, 'on', ?)",
    [digest],
  );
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
  test('acts as on with nothing stored, and follows the person without a consent', async () => {
    expect(await automatic()).toBe(true);
    await f.setting.write(false);
    expect(await automatic()).toBe(false);
    await f.consent.grant(accountA);
    expect(await automatic()).toBe(false);
    await f.setting.write(true);
    expect(await automatic()).toBe(true);
  });
  test('a stored on whose receipt was withdrawn becomes off for good', async () => {
    await f.setting.read();
    await storedOn((await f.consent.grant(accountA))!);
    expect(await automatic()).toBe(true);
    await f.receipts.clear();
    expect(await automatic()).toBe(false);
    expect(await f.setting.read()).toEqual({ state: 'off' });
    await f.consent.grant(accountA);
    expect(await automatic()).toBe(false);
  });
  test('an unreadable receipt keeps a stored on', async () => {
    await f.setting.read();
    const digest = (await f.consent.grant(accountA))!;
    await storedOn(digest);
    const has = jest
      .spyOn(f.receipts, 'has')
      .mockRejectedValue(new Error('Protected data is unavailable.'));
    expect(await automatic()).toBe(true);
    has.mockRestore();
    expect(await f.setting.read()).toEqual({
      state: 'on',
      grantedDigest: digest,
    });
  });
  test('retiring one withdrawn receipt keeps a newer choice', async () => {
    await f.setting.write(true);
    await f.setting.retire('a'.repeat(64));
    expect(await f.setting.read()).toEqual({ state: 'unset' });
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
    await f.setting.write(false);
    expect(await check({ status: 'selection-required' })).toEqual({
      status: 'disabled',
    });
    expect((await check(photoModel, 'manual')).status).toBe('consent_required');

    await f.setting.write(true);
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
    await consentTo(f.consent, input.input);
    expect((await check(photoModel)).status).toBe('ready');
  });
});
