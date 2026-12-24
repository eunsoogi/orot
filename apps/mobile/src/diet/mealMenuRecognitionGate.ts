import type { ConversationPhotoInput } from '../aiFeatures/integration/conversationModelPhotoInput';
import { resolveFeaturePhotoInput } from '../aiFeatures/integration/featurePhotoInput';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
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
 *    saved choice, its OS route or its app photo integration is not usable now);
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
  | {
      readonly status: 'consent_required';
      readonly input: SupportedPhotoInput;
      /** The one exception that opens the consent step during registration. */
      readonly askAtRegistration?: true;
    }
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
  // One resolution for every provider: account ports and Apple routes alike.
  const photoInput = await resolveFeaturePhotoInput(selected);
  if (photoInput.status !== 'supported') return { status: photoInput.status };
  // On-device analysis needs no connection, so only remote routes stop offline.
  if (
    photoInput.destination !== 'on-device' &&
    (await input.isOffline?.().catch(() => false))
  )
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
  if (automatic === 'on') return { status: 'ready', input: photoInput };
  return {
    status: 'consent_required',
    input: photoInput,
    ...(automatic === 'earlier_text' ? { askAtRegistration: true } : {}),
  };
}
