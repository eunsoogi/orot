import {
  boundImageInputPort,
  type ImageInputPort,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { directPhotoPort } from './directPhotoPort';

export type ResolvedImageInputPort = ImageInputPort & {
  /** Disclosed recipient fixed by a remote account port, when it names one. */
  readonly recipient?: string;
};

let platformPortsBound = false;

/**
 * The one adapter lookup behind feature photo flows. Every shipped image route is
 * found by provider instance, never by vendor or model name:
 * - ChatGPT Plan and registered API-key vendor ports through `directPhotoPort`;
 * - Apple on-device and Private Cloud Compute ports bound in `apple/imageInput`.
 * A provider without a port has no app image integration and is never offered one.
 */
export function imageInputPort(
  provider: LanguageModelProvider,
): ResolvedImageInputPort | undefined {
  const direct = directPhotoPort(provider);
  if (direct)
    return {
      model: direct.model,
      recipient: direct.recipient,
      destination: 'remote',
      send: ({ text, jpegBase64s, signal, isCurrent, onFailure }) =>
        direct.send({
          text,
          ...(jpegBase64s.length === 1
            ? { jpegBase64: jpegBase64s[0]! }
            : { jpegBase64s }),
          signal,
          isCurrent,
          onFailure,
        }),
    };
  if (!platformPortsBound) {
    platformPortsBound = true;
    // Loaded on first use so modules that never send photos skip the native wrapper.
    (
      require('./apple/imageInput') as typeof import('./apple/imageInput')
    ).bindAppleImageInput();
  }
  return boundImageInputPort(provider);
}

/** The platform cloud model has an analysis port but no direct Conversation
 * sender. A provider id alone can validate a catalog row, never a live route. */
export function isRemotePlatformImageTarget(
  providerId: string,
  modelId?: string,
  instance?: Pick<LanguageModelProvider, 'id'>,
) {
  const { APPLE_PCC_PROVIDER_ID, APPLE_PCC_MODEL_ID } =
    require('./selection/privateCloudCompute') as typeof import('./selection/privateCloudCompute');
  return (
    providerId === APPLE_PCC_PROVIDER_ID &&
    (modelId === undefined || modelId === APPLE_PCC_MODEL_ID) &&
    (!instance ||
      instance ===
        (require('./apple') as typeof import('./apple'))
          .applePrivateCloudComputeProvider)
  );
}
