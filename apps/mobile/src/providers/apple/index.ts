import { recapTransformation } from './recapRequest';
import {
  AppleFoundationModelsProvider,
  AppleOnDeviceFoundationModelsProvider,
} from '@orot/provider-apple';
import { appleContextTokenCounter } from './contextTokenCounter';
import {
  appleFoundationModelsNativeBridge,
  applePrivateCloudComputeNativeBridge,
} from './nativeBridge';

export const appleFoundationModelsProvider =
  new AppleOnDeviceFoundationModelsProvider(
    appleFoundationModelsNativeBridge,
    appleContextTokenCounter,
  );

export const applePrivateCloudComputeProvider =
  new AppleFoundationModelsProvider(
    applePrivateCloudComputeNativeBridge,
    'private-cloud-compute',
  );

/** The selected Apple identity remains unchanged while Recap uses a text-only transformation. */
export function appleRecapProvider() {
  return recapTransformation(appleFoundationModelsProvider);
}

export {
  appleAvailabilityMessage,
  appleGenerationFailureMessage,
} from './availabilityMessage';
