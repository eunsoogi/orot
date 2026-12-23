import type { AppleAvailabilityStatus } from '@orot/provider-apple';
import type { ChatGPTPlanModelDescriptor } from '@orot/provider-openai';
import {
  appleFoundationModelsProvider,
  appleAvailabilityMessage,
} from '../apple';
import { createOpenAIPlanProvider } from '../openai';
import { declaredContextWindow } from './contextWindow';
import { providerSelectionText } from './text';
import type { ProviderSelectionOption } from './types';

// The visit recommendation request is text based and may call local record tools.
// It does not use schema output or model token streaming for provider execution.
export const visitRecommendationRequirements = {
  inputTypes: ['text'],
  toolCalling: true,
} as const;

export const APPLE_FOUNDATION_MODEL_SELECTION_ID =
  'apple-foundation-models-system-default';

/** An available model must report its own window size (iOS 26.4 or later).
 * Without one the model is not offered, because no size is assumed for it.
 * Native admission without a usable size means that the system has not read the
 * size yet: the model stays available, and requests wait for the size. */
export function createAppleSelectionOption(
  status: AppleAvailabilityStatus,
  nativeContextWindow?: number,
  nativeContextAdmission?: boolean,
): ProviderSelectionOption {
  const { contextWindowTokens } = declaredContextWindow(nativeContextWindow);
  const admitted = nativeContextAdmission === true;
  const unavailableMessage =
    status === 'available' && contextWindowTokens === undefined && !admitted
      ? providerSelectionText.appleRequiresNewerSystem
      : appleUnavailableMessage(status);
  // Apple exposes the system-selected model as one choice, not a versioned catalog.
  return {
    provider: appleFoundationModelsProvider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    displayName: 'Apple Intelligence',
    privacyBoundary: 'on-device',
    ...(unavailableMessage !== null
      ? {}
      : contextWindowTokens === undefined
        ? { nativeContextProbePending: true as const }
        : {
            ...(admitted ? { nativeContextAdmission: true as const } : {}),
            contextWindowTokens,
          }),
    availability:
      unavailableMessage === null
        ? { status: 'available' }
        : { status: 'unavailable', message: unavailableMessage },
  };
}

export async function loadAppleSelectionOption(): Promise<ProviderSelectionOption> {
  try {
    const availability = await appleFoundationModelsProvider.getAvailability();
    return createAppleSelectionOption(
      availability.status,
      availability.contextWindowTokens,
      availability.nativeContextAdmission,
    );
  } catch {
    return {
      provider: appleFoundationModelsProvider,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
      displayName: 'Apple Intelligence',
      privacyBoundary: 'on-device',
      availability: {
        status: 'unavailable',
        message: providerSelectionText.appleStatusError,
      },
    };
  }
}

/** Gives a size that is still being read up to one second before a request is
 * sized. The last answer is returned even when the size is still missing. */
export async function loadSizedAppleOption(
  load: () => Promise<ProviderSelectionOption>,
): Promise<ProviderSelectionOption> {
  let option = await load();
  for (const delayMs of [120, 880]) {
    if (!option.nativeContextProbePending) break;
    await new Promise<void>(done => {
      setTimeout(done, delayMs);
    });
    option = await load();
  }
  return option;
}

export function createChatGPTSelectionOptions(
  issuedClientID: string,
  models: readonly ChatGPTPlanModelDescriptor[],
): readonly ProviderSelectionOption[] {
  if (
    !issuedClientID.trim() ||
    issuedClientID !== issuedClientID.trim() ||
    issuedClientID.length > 1024
  ) {
    throw new Error(providerSelectionText.chatGPTAccountRequired);
  }

  // The catalog has no per-model feature metadata, so use the adapter's declared capabilities.
  return models.map(model => ({
    provider: createOpenAIPlanProvider(issuedClientID, model),
    modelId: model.slug,
    displayName: model.displayName,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    defaultConversationHistoryBudget: true,
  }));
}

function appleUnavailableMessage(
  status: AppleAvailabilityStatus,
): string | null {
  switch (status) {
    case 'unsupportedOS':
    case 'entitlementRequired':
    case 'quotaExceeded':
      return appleAvailabilityMessage(status);
    case 'available':
      return null;
    case 'disabled':
      return providerSelectionText.appleDisabled;
    case 'modelNotReady':
      return providerSelectionText.appleModelNotReady;
    case 'unavailable':
      return providerSelectionText.appleUnavailable;
    case 'unsupportedDevice':
      return providerSelectionText.appleUnsupportedDevice;
    case 'unsupportedLanguage':
      return providerSelectionText.appleUnsupportedLanguage;
  }
}
