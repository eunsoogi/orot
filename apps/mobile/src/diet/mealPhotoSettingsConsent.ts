import { conversationTransmissionCopy } from '../agent/execution/conversationTransmissionDisclosure';
import { settingsConsentCredential } from '../agent/execution/settingsConsentCredential';
import {
  disclosedInformation,
  type DisclosureParagraph,
  type SettingsDisclosureSummary,
} from '../agent/execution/settingsDisclosureSummary';
import type {
  ConsentPart,
  ModelSettingsSection,
} from '../agent/execution/unifiedConsent';
import { resolveFeaturePhotoInput } from '../aiFeatures/integration/featurePhotoInput';
import { t } from '../i18n';
import { apiKeyRecipientDisplayName } from '../providers/apiKey/apiKeyProviderRegistry';
import { apiKeySelectionNotices } from '../providers/apiKey/ApiKeyVendorNotices';
import {
  capturePhotoModelCredentialFence,
  usesPhotoCredentialEpoch,
} from '../providers/photoCredentials';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { sameSelection } from '../providers/selection/savedSelectionRecord';
import { optionRecipient } from '../providers/selection/selectedAiProviderResolution';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';
import {
  dietClassificationOption,
  loadDietClassificationSelection,
  resolveDietClassificationPhoto,
} from './dietClassificationModel';
import {
  mealMenuAutoAnalysisStore,
  retireWithdrawnMealMenuAutoAnalysis,
} from './mealMenuAutoAnalysisSetting';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
  mealMenuClassificationOption,
} from './mealMenuClassificationModel';
import {
  dayPhotoScope,
  localMealMenuRecognitionConsent,
  mealMenuRecognitionConsentScope,
  staysOnDevice,
  type MealMenuRecognitionTarget,
} from './mealMenuRecognitionConsent';

/** What one model can receive meal photos for; each use keeps its own consent scope. */
const uses = {
  menu: {
    scope: mealMenuRecognitionConsentScope,
    text: 'modelSettings.consentMealMenuPhotos',
    kind: 'meal-photos',
    allows: mealMenuClassificationOption,
  },
  day: {
    scope: dayPhotoScope,
    text: 'modelSettings.consentDayPhotos',
    kind: 'day-photos',
    allows: dietClassificationOption,
  },
} as const;
export type MealPhotoUse = keyof typeof uses;

/** The meal photo part of the unified consent of one model, bound to its account. */
export interface MealPhotoReview {
  /** The unified consent of a model that only receives meal photos. */
  readonly summary: SettingsDisclosureSummary;
  /** One text for each use this model serves. */
  readonly paragraphs: readonly DisclosureParagraph[];
  /** Whether the menu text is part of it. */
  readonly menu: boolean;
  /** The uses with a consent and the uses without one, for the one consent of a save. */
  parts(proveMissing?: true): Promise<readonly ConsentPart[]>;
  /** Records every shown use after the one explicit tap; false when none was stored. */
  grant(current: () => boolean, proveMissing?: true): Promise<boolean>;
}

function reviewFor(
  target: MealMenuRecognitionTarget,
  modelName: string,
  served: readonly MealPhotoUse[],
): MealPhotoReview | null {
  if (!served.length) return null;
  const accountCurrent = capturePhotoModelCredentialFence();
  const consentFor = (use: MealPhotoUse) =>
    localMealMenuRecognitionConsent(uses[use].scope);
  const paragraphs = served.map(use => ({
    kind: uses[use].kind,
    text: t(uses[use].text, {
      recipient: apiKeyRecipientDisplayName(target.recipient),
      model: modelName,
    }),
  }));
  return {
    paragraphs,
    summary: {
      providerId: target.providerId,
      modelId: target.modelId,
      recipient: target.recipient,
      subtitle: t('medicalAppointments.inferenceDisclosure.title'),
      ...disclosedInformation(paragraphs),
      notice: conversationTransmissionCopy('conversation').notice,
      vendorNotices: apiKeySelectionNotices(target.providerId),
    },
    menu: served.includes('menu'),
    async parts(proveMissing) {
      const recorded = await Promise.all(
        served.map(use => consentFor(use).recorded(target)),
      );
      return [false, true].flatMap(covered => {
        const sent = served.filter((_, index) => recorded[index] === covered);
        const part = reviewFor(target, modelName, sent);
        return part
          ? [
              {
                section: sent.includes('day') ? 'day' : 'menu',
                summary: part.summary,
                missing: !covered,
                async grant(current: () => boolean) {
                  if (!(await part.grant(current, proveMissing)))
                    throw new Error('Meal photo consent was not saved');
                },
              },
            ]
          : [];
      });
    },
    async grant(current, proveMissing) {
      const live = () => current() && accountCurrent();
      // A key saved before keys had an identity gets one only from this decision.
      if (live() && usesPhotoCredentialEpoch(target.providerId))
        await settingsConsentCredential(target.providerId, true);
      if (
        served.includes('menu') &&
        !(await retireWithdrawnMealMenuAutoAnalysis({
          store: mealMenuAutoAnalysisStore,
          consent: consentFor('menu'),
        }))
      )
        return false;
      const [first, ...others] = served;
      const more = others.map(use => uses[use].scope);
      return Boolean(
        await consentFor(first!).grant(target, live, more, proveMissing),
      );
    },
  };
}

/** The models in effect once `confirmed` is saved for its feature. */
async function modelsAfter(
  feature: ModelSettingsSection | null,
  confirmed: ProviderSelection | null,
): Promise<Record<MealPhotoUse, ProviderSelection | null>> {
  const menu = async () =>
    feature === 'menu'
      ? confirmed
      : ((await mealMenuClassificationModelStore.loadStrict()) ??
        (feature === 'conversation'
          ? confirmed
          : await providerSelectionStore.loadStrict()));
  const day = async () =>
    feature === 'day' ? confirmed : await loadDietClassificationSelection();
  // An unreadable choice is not named: nothing is sent for it without its own consent.
  return {
    menu: await menu().catch(() => null),
    day: await day().catch(() => null),
  };
}

/**
 * The meal photo part of the consent for confirming `option` in the model settings.
 * `null` when its photos stay on the device or it serves no meal photo use.
 */
export async function reviewMealPhotosForOption(
  feature: 'conversation' | MealPhotoUse,
  option: ProviderSelectionOption,
): Promise<MealPhotoReview | null> {
  if (option.privacyBoundary !== 'selected-context-remote') return null;
  const selection = { providerId: option.provider.id, modelId: option.modelId };
  const models = await modelsAfter(feature, selection);
  let served = (['menu', 'day'] as const).filter(
    use => sameSelection(models[use], selection) && uses[use].allows(option),
  );
  const recipient = optionRecipient(option);
  // A platform route tells only at run time whether its model can see photos.
  if (served.includes('menu')) {
    const input = await resolveFeaturePhotoInput({
      status: 'ready',
      selection,
      option,
      provider: option.provider,
      modelId: option.modelId,
      recipient,
      remoteProcessing: true,
    });
    if (input.status === 'unsupported')
      served = served.filter(use => use !== 'menu');
  }
  return reviewFor(
    { ...selection, recipient, destination: 'remote' },
    option.displayName,
    served,
  );
}

/** The photo consents of the menu and day models that a save leaves as they are. */
export async function reviewOtherMealPhotos(
  saving: ModelSettingsSection | null,
  confirmed: ProviderSelection | null,
): Promise<readonly ConsentPart[]> {
  const models = await modelsAfter(saving, confirmed);
  const kept = (['menu', 'day'] as const).filter(
    use =>
      models[use] !== null &&
      // The model being saved names the photos it receives itself.
      !(confirmed && sameSelection(models[use], confirmed)),
  );
  const parts = await Promise.all(
    kept.map(async use => {
      const photo = await (
        use === 'day'
          ? resolveDietClassificationPhoto()
          : captureMealMenuModel()
              .resolveSelected()
              .then(resolveFeaturePhotoInput)
      ).catch(() => null);
      if (photo?.status !== 'supported' || staysOnDevice(photo)) return [];
      return (await reviewFor(photo, photo.modelName, [use])?.parts()) ?? [];
    }),
  );
  return parts.flat();
}
