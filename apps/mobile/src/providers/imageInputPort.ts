import {
  boundImageInputPort,
  type ImageInputPort,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { apiPhotoPort } from './apiKey/apiKeyMedia';
import { directPhotoPort } from './directPhotoPort';

export type ResolvedImageInputPort = {
  readonly port: ImageInputPort;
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
  selectedRecipient: string,
): ResolvedImageInputPort | undefined {
  const direct = directPhotoPort(provider);
  if (direct) {
    // Keep the account's catalog binding separate from the general image port.
    // Rebinding an instance must neither transfer its grant nor enable a fallback.
    if (
      direct.port !== boundImageInputPort(provider) ||
      (apiPhotoPort(provider) && direct.recipient !== selectedRecipient)
    )
      return;
    return { port: direct.port, recipient: direct.recipient };
  }
  if (!platformPortsBound) {
    platformPortsBound = true;
    // Loaded on first use so modules that never send photos skip the native wrapper.
    (
      require('./apple/imageInput') as typeof import('./apple/imageInput')
    ).bindAppleImageInput();
  }
  // A generic port (even one claiming a recipient) has no account authority.
  const port = boundImageInputPort(provider);
  return port ? { port } : undefined;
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
