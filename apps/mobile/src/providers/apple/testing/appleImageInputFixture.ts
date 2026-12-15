import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import type { SelectedAiResolution } from '../../../aiFeatures/integration/provider';
import { t } from '../../../i18n';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../selection/options';
import { APPLE_PCC_MODEL_ID } from '../../selection/privateCloudCompute';
import {
  bindAppleImageInput,
  type AppleImageNative,
  type AppleImageRequest,
  type AppleImageRoute,
} from '../imageInput';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

/**
 * Synthetic Apple Intelligence image routes: a scripted native image module bound to
 * fresh on-device and Private Cloud Compute provider instances. No SDK, device,
 * network or real photo is involved; `requests` records what reached the native
 * boundary so tests can prove the photo bytes and route of every submission.
 */
export function appleImageInputFixture(
  options: {
    support?: Partial<Record<AppleImageRoute, string>>;
    reply?: (request: AppleImageRequest) => Promise<unknown>;
  } = {},
) {
  const requests: AppleImageRequest[] = [];
  const native = {
    getImageInputSupport: jest.fn(
      async (route: AppleImageRoute) => options.support?.[route] ?? 'supported',
    ),
    analyzeImages: jest.fn(async (request: AppleImageRequest) => {
      requests.push(request);
      return options.reply
        ? options.reply(request)
        : { text: '김치찌개\n계란말이' };
    }),
    cancel: jest.fn(),
  } satisfies AppleImageNative;
  const providers = {
    onDevice: new AppleFoundationModelsProvider(new FakeNativeBridge()),
    privateCloud: new AppleFoundationModelsProvider(
      new FakeNativeBridge(),
      'private-cloud-compute',
    ),
  };
  bindAppleImageInput(() => native, providers);

  function selection(route: AppleImageRoute): ReadySelection {
    const local = route === 'on-device';
    const provider = local ? providers.onDevice : providers.privateCloud;
    const modelId = local
      ? APPLE_FOUNDATION_MODEL_SELECTION_ID
      : APPLE_PCC_MODEL_ID;
    return {
      status: 'ready',
      provider,
      modelId,
      recipient: local
        ? t('nextVisit.recipient.onDevice')
        : t('provider.pcc.recipient'),
      remoteProcessing: !local,
      option: {
        provider,
        modelId,
        displayName: 'Apple Intelligence',
        privacyBoundary: local ? 'on-device' : 'selected-context-remote',
        availability: { status: 'available' },
      },
      selection: { providerId: provider.id, modelId },
    };
  }
  return {
    native,
    requests,
    onDevice: selection('on-device'),
    privateCloud: selection('private-cloud-compute'),
  };
}
