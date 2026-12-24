import {
  bindImageInputPort,
  captureDirectPhotoGroup,
  type ImageInputPort,
  type ImageInputSupport,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { appleNativeFailure } from '@orot/provider-apple';
import { APPLE_PCC_MODEL_ID } from '../selection/privateCloudCompute';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../selection/options';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '.';
import { appleFoundationModelsNative } from './nativeBridge';

/**
 * Apple Intelligence image input (iOS 27 Foundation Models). The two routes are
 * separate destinations with separate consent targets: `on-device` keeps photo bytes
 * on this iPhone, `private-cloud-compute` sends them to Apple's PCC. A route never
 * falls back to the other one, and older iOS versions report `unavailable` because
 * the native module rejects the route there.
 */
export type AppleImageRoute = 'on-device' | 'private-cloud-compute';
export type AppleImageRequest = Readonly<{
  route: AppleImageRoute;
  prompt: string;
  jpegBase64s: readonly string[];
}>;

/** The native calls this port needs; production reads them from the one wrapper. */
export interface AppleImageNative {
  getImageInputSupport?(route: AppleImageRoute): Promise<string>;
  analyzeImages?(request: AppleImageRequest, id: string): Promise<unknown>;
  cancel(requestId: string): void;
}

/** Native statuses: `supported` only when the exact SDK model advertises vision. */
function closedSupport(status: unknown): ImageInputSupport {
  if (status === 'supported') return 'supported';
  return status === 'modelUnsupported' ? 'model-unsupported' : 'unavailable';
}

/** Native tags of a request that ended before the model answered it. */
const UNANSWERED: readonly unknown[] = [
  undefined,
  'GENERATION_FAILED',
  'PCC_NETWORK_UNAVAILABLE',
];

let requestSequence = 0;

export function createAppleImageInputPort(
  route: AppleImageRoute,
  model: string,
  native: () => AppleImageNative | undefined,
): ImageInputPort {
  return {
    model,
    destination: route === 'on-device' ? 'on-device' : 'remote',
    async support() {
      const module = native();
      if (!module?.getImageInputSupport || !module.analyzeImages)
        return 'unavailable';
      try {
        return closedSupport(await module.getImageInputSupport(route));
      } catch {
        return 'unavailable';
      }
    },
    async send({ text, jpegBase64s, signal, isCurrent, onFailure }) {
      const module = native();
      const photos = captureDirectPhotoGroup(jpegBase64s);
      const current = () => {
        try {
          return !signal.aborted && isCurrent();
        } catch {
          return false;
        }
      };
      if (!module?.analyzeImages || !photos || text.length > 4000) return null;
      if (!current()) return null;
      const id = `apple-image-${route}-${(requestSequence += 1)}`;
      const cancel = () => module.cancel(id);
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const reply = await module.analyzeImages(
          { route, prompt: text, jpegBase64s: photos },
          id,
        );
        if (!current()) return null;
        const value = (reply as { text?: unknown } | null)?.text;
        const answer = typeof value === 'string' ? value.trim() : '';
        if (!answer)
          onFailure?.({
            code: 'malformed_response',
            message: 'The Apple model answered the photo without text.',
            retryable: false,
            answered: true,
          });
        return answer || null;
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (current())
          onFailure?.({
            ...appleNativeFailure(error),
            ...(UNANSWERED.includes(code) ? {} : { answered: true as const }),
          });
        return null;
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}

/** Binds each route to its own provider instance and exact selection model id. */
export function bindAppleImageInput(
  native: () => AppleImageNative | undefined = appleFoundationModelsNative,
  providers: {
    onDevice: LanguageModelProvider;
    privateCloud: LanguageModelProvider;
  } = {
    onDevice: appleFoundationModelsProvider,
    privateCloud: applePrivateCloudComputeProvider,
  },
) {
  bindImageInputPort(
    providers.onDevice,
    createAppleImageInputPort(
      'on-device',
      APPLE_FOUNDATION_MODEL_SELECTION_ID,
      native,
    ),
  );
  bindImageInputPort(
    providers.privateCloud,
    createAppleImageInputPort(
      'private-cloud-compute',
      APPLE_PCC_MODEL_ID,
      native,
    ),
  );
}
