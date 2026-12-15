import { render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { readMeal } from '@orot/storage';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { t } from '../../i18n';
import { appleImageInputFixture } from '../../providers/apple/testing/appleImageInputFixture';
import { DietMenuAnalysisConsent } from '../DietMenuAnalysisConsent';
import { DietMenuAnalysisProgress } from '../DietMenuAnalysisProgress';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import {
  checkMealMenuRecognition,
  recognitionTarget,
} from '../mealMenuRecognitionGate';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

/**
 * Apple Intelligence routes in the shared meal photo flow: support is read from the
 * exact route at runtime, a model limitation stays distinct from an unusable route,
 * the on-device and Private Cloud Compute destinations keep separate consent, and a
 * failed on-device analysis never falls back to the cloud.
 */
type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  f = await lookupFixture();
  f.photoSource.cleanPhotos.mockImplementation(async ids =>
    ids.map(() => syntheticDirectJPEG),
  );
});
afterEach(() => {
  jest.restoreAllMocks();
  f.close();
});

const check = (
  selected: SelectedAiResolution,
  isOffline?: () => Promise<boolean>,
) =>
  checkMealMenuRecognition({
    trigger: 'manual',
    resolveSelected: async () => selected,
    setting: f.setting,
    consent: f.consent,
    isOffline,
  });

test.each([
  ['modelUnsupported', 'unsupported'],
  ['unsupportedOS', 'unavailable'],
  ['entitlementRequired', 'unavailable'],
  ['disabled', 'unavailable'],
  ['modelNotReady', 'unavailable'],
] as const)('native %s reads as %s without sending', async (status, gate) => {
  const apple = appleImageInputFixture({
    support: { 'on-device': status, 'private-cloud-compute': status },
  });
  expect(await check(apple.onDevice)).toEqual({ status: gate });
  expect(await check(apple.privateCloud)).toEqual({ status: gate });
  expect(apple.native.analyzeImages).not.toHaveBeenCalled();
});

test('a missing native image bridge or unavailable choice is unavailable', async () => {
  const apple = appleImageInputFixture();
  apple.native.getImageInputSupport.mockRejectedValue(new Error('no bridge'));
  expect(await check(apple.onDevice)).toEqual({ status: 'unavailable' });
  const fresh = appleImageInputFixture();
  const unavailable = {
    ...fresh.privateCloud,
    option: {
      ...fresh.privateCloud.option,
      availability: { status: 'unavailable' as const, message: 'synthetic' },
    },
  };
  expect(await check(unavailable)).toEqual({ status: 'unavailable' });
  expect(fresh.native.getImageInputSupport).not.toHaveBeenCalled();
});

test('a privacy boundary that disagrees with the route is never offered photos', async () => {
  const apple = appleImageInputFixture();
  expect(await check({ ...apple.onDevice, remoteProcessing: true })).toEqual({
    status: 'unsupported',
  });
  expect(
    await check({
      ...apple.privateCloud,
      option: { ...apple.privateCloud.option, privacyBoundary: 'on-device' },
    }),
  ).toEqual({ status: 'unsupported' });
});

test('a text-only model takes the same entry path and stays unsupported', async () => {
  const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol', supportsPhoto: false });
  expect(await check(plan.input.selected)).toEqual({ status: 'unsupported' });
  expect(plan.startPhotoResponse).not.toHaveBeenCalled();
});

test('on-device needs no connection; Private Cloud Compute stops offline', async () => {
  const apple = appleImageInputFixture();
  const offline = async () => true;
  expect((await check(apple.onDevice, offline)).status).toBe(
    'consent_required',
  );
  expect(await check(apple.privateCloud, offline)).toEqual({
    status: 'offline',
  });
});

test('on-device and Private Cloud Compute keep separate consent', async () => {
  const apple = appleImageInputFixture();
  const local = await check(apple.onDevice);
  const cloud = await check(apple.privateCloud);
  if (!('input' in local) || !('input' in cloud)) throw new Error('gate');
  expect(local.input.destination).toBe('on-device');
  expect(cloud.input.destination).toBe('remote');
  await f.consent.grant(recognitionTarget(local.input));
  expect((await check(apple.onDevice)).status).toBe('ready');
  expect((await check(apple.privateCloud)).status).toBe('consent_required');
});

test('a failed on-device analysis never falls back to the cloud', async () => {
  const apple = appleImageInputFixture({
    reply: async () => {
      throw Object.assign(new Error('synthetic'), {
        code: 'APPLE_MODEL_UNAVAILABLE',
        status: 'modelNotReady',
      });
    },
  });
  await f.addMeal('meal-1');
  const ports = createDietMenuAnalysisPorts({
    resolveSelected: async () => apple.onDevice,
    setting: f.setting,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
  const asked = await ports.check('manual');
  if (asked.status !== 'consent_required') throw new Error(asked.status);
  await ports.agree(asked.input);
  const run = await ports.run({
    mealIds: ['meal-1'],
    photoInput: asked.input,
    signal: new AbortController().signal,
  });
  expect(run.outcomes).toEqual([
    expect.objectContaining({ status: 'failed', reason: 'unavailable' }),
  ]);
  expect(apple.requests.map(request => request.route)).toEqual(['on-device']);
  const stored = await readMeal(f.database, 'meal-1');
  expect(stored?.meal.menuItems).toEqual([]);
  expect(stored?.menuRecognition).toBeNull();
});

test.each(['onDevice', 'privateCloud'] as const)(
  'consent and progress for %s name the destination and its transfer wording',
  async route => {
    const apple = appleImageInputFixture();
    const gate = await check(apple[route]);
    if (!('input' in gate)) throw new Error(gate.status);
    const view = await render(
      <>
        <DietMenuAnalysisConsent
          input={gate.input}
          agreeing={false}
          failed={false}
          onAgree={jest.fn()}
          onSkip={jest.fn()}
        />
        <DietMenuAnalysisProgress
          input={gate.input}
          total={1}
          finished={0}
          photoCount={4}
          onSkip={jest.fn()}
        />
      </>,
    );
    expect(view.getByText(gate.input.recipient)).toBeTruthy();
    if (route === 'onDevice') {
      expect(view.getByText(t('diet.consent.titleOnDevice'))).toBeTruthy();
      expect(view.getByText(t('diet.consent.cautionOnDevice'))).toBeTruthy();
      // No visible text, announcement or label implies a send off the iPhone.
      expect(view.queryAllByText(/보내|전송|받는 곳/)).toEqual([]);
      expect(
        view.getByTestId('diet-analysis-recipient').props.accessibilityLabel ??
          '',
      ).not.toMatch(/받는 곳/);
      expect(
        AccessibilityInfo.announceForAccessibility,
      ).not.toHaveBeenCalledWith(expect.stringMatching(/보내/));
    } else {
      expect(view.getByText(t('diet.consent.title'))).toBeTruthy();
      expect(view.queryByText(t('diet.consent.titleOnDevice'))).toBeNull();
    }
    await view.unmount();
  },
);
