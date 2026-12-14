import {
  conversationModelPhotoInput,
  type ConversationPhotoInput,
} from '../aiFeatures/integration/conversationModelPhotoInput';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { appleFoundationModelsProvider } from '../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../providers/selection/options';
import {
  resolveMealMenuAutoAnalysis,
  type MealMenuAutoAnalysisStore,
} from './mealMenuAutoAnalysisSetting';
import type {
  MealMenuRecognitionConsent,
  MealMenuRecognitionTarget,
} from './mealMenuRecognitionConsent';

export type SupportedPhotoInput = Extract<
  ConversationPhotoInput,
  { status: 'supported' }
>;

/**
 * What happens before the analysis screen (SPEC 3.3), checked in this order:
 * 1. automatic analysis is off (registration only) -> `disabled`, silently;
 * 2. no conversation model chosen -> `unselected`;
 * 3. the chosen model cannot receive photos -> `unsupported` (`unavailable` when the
 *    saved choice or its Diet photo integration is not currently available);
 * 4. no internet connection -> `offline`;
 * 5. no consent for this account and model -> `consent_required`.
 * Only `ready` may send. No other AI is picked or switched on automatically.
 */
export type MealMenuRecognitionGate =
  | { readonly status: 'disabled' }
  | { readonly status: 'unselected' }
  | { readonly status: 'unsupported' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'offline' }
  | { readonly status: 'consent_required'; readonly input: SupportedPhotoInput }
  | { readonly status: 'ready'; readonly input: SupportedPhotoInput };

export type MealMenuRecognitionTrigger =
  /** Right after new meals are saved. Respects the automatic analysis setting. */
  | 'registration'
  /** "{받는 곳}로 메뉴 찾기" on the meal detail. Works even when automatic analysis is off. */
  | 'manual';

export function recognitionTarget(
  input: SupportedPhotoInput,
): MealMenuRecognitionTarget {
  return {
    providerId: input.providerId,
    modelId: input.modelId,
    recipient: input.recipient,
  };
}

export async function checkMealMenuRecognition(input: {
  readonly trigger: MealMenuRecognitionTrigger;
  readonly resolveSelected: () => Promise<SelectedAiResolution>;
  readonly setting: MealMenuAutoAnalysisStore;
  readonly consent: MealMenuRecognitionConsent;
  /**
   * Optional connectivity probe. The app has no reachability API yet, so production
   * leaves it out and an offline device is reported by the send itself (`offline`).
   */
  readonly isOffline?: () => Promise<boolean>;
}): Promise<MealMenuRecognitionGate> {
  if (
    input.trigger === 'registration' &&
    (await input.setting.read()).state === 'off'
  )
    return { status: 'disabled' };
  let selected: SelectedAiResolution;
  try {
    selected = await input.resolveSelected();
  } catch {
    selected = { status: 'unavailable' };
  }
  const photoInput = conversationModelPhotoInput(selected);
  // The generic direct-photo port is Plan-only. Its unsupported response
  // cannot establish what the exact Apple on-device model can actually see.
  if (
    photoInput.status === 'unsupported' &&
    selected.status === 'ready' &&
    selected.provider === appleFoundationModelsProvider &&
    selected.option.provider === selected.provider &&
    selected.selection.providerId === selected.provider.id &&
    selected.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID &&
    selected.option.modelId === selected.modelId &&
    selected.selection.modelId === selected.modelId &&
    !selected.remoteProcessing &&
    selected.option.privacyBoundary === 'on-device'
  )
    return { status: 'unavailable' };
  if (photoInput.status !== 'supported') return { status: photoInput.status };
  if (await input.isOffline?.().catch(() => false))
    return { status: 'offline' };
  const target = recognitionTarget(photoInput);
  if (input.trigger === 'manual')
    return (await input.consent.has(target))
      ? { status: 'ready', input: photoInput }
      : { status: 'consent_required', input: photoInput };
  const automatic = await resolveMealMenuAutoAnalysis({
    store: input.setting,
    consent: input.consent,
    target,
  });
  if (automatic === 'off') return { status: 'disabled' };
  return automatic === 'on'
    ? { status: 'ready', input: photoInput }
    : { status: 'consent_required', input: photoInput };
}
