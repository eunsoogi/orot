import { recapTransformation } from './recapRequest';
import {
  AppleFoundationModelsProvider,
  AppleOnDeviceFoundationModelsProvider,
} from '@orot/provider-apple';
import { appleContextTokenCounter } from './contextTokenCounter';
import { keepAppleConversation } from './keptConversationBridge';
import {
  appleFoundationModelsNativeBridge,
  appleKeptConversationTransport,
  applePrivateCloudComputeNativeBridge,
} from './nativeBridge';

export const appleFoundationModelsProvider =
  new AppleOnDeviceFoundationModelsProvider(
    keepAppleConversation(
      appleFoundationModelsNativeBridge,
      appleKeptConversationTransport,
    ),
    appleContextTokenCounter,
  );

export const applePrivateCloudComputeProvider =
  new AppleFoundationModelsProvider(
    applePrivateCloudComputeNativeBridge,
    'private-cloud-compute',
  );

/** The selected Apple identity remains unchanged while Recap uses shared reads. */
export function appleRecapProvider() {
  return recapTransformation(appleFoundationModelsProvider);
}

export {
  appleAvailabilityMessage,
  appleGenerationFailureMessage,
} from './availabilityMessage';
