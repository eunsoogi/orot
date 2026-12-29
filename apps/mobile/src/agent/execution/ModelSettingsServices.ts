import { prepareJointCalendarReview } from './prepareJointCalendarReview';
import { createCalendarDecisionsOption } from '../../providers/calendarDecisions/calendarDecisionsAdapter';
import type { saveReviewedOpenAiVoicePair } from '../../voiceSettings/saveReviewedOpenAiVoicePair';
import type { voicePairCovered } from '../../voiceSettings/voicePairConsentPart';
import type {
  ProviderSelectionOption,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import type { RemainingConsentsInput } from './remainingConsents';
import type { ConsentPart } from './unifiedConsent';
import type { MealPhotoReview } from '../../diet/mealPhotoSettingsConsent';
import { createContext, useContext } from 'react';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { readMealRecordGrant } from './mealRecordGrant';
import type { DisclosureKind } from './settingsDisclosureSummary';
import { alreadyApprovedModelSettings } from './alreadyApprovedModelSettings';
import { productionSettingsConsentReadServices } from './SettingsConsentReadServices';
import { saveModelSettingsConsent } from './saveModelSettingsConsent';

export interface ModelSettingsServices {
  readonly voice: Pick<
    typeof voiceSettingsStore,
    | 'load'
    | 'save'
    | 'accountStatus'
    | 'accountRevisionMatches'
    | 'discoverModels'
    | 'subscribe'
  > &
    Partial<Pick<typeof voiceSettingsStore, 'loadDisplayModelCatalog'>>;
  readonly voicePair?: {
    readonly runtimeAvailable: boolean;
    readonly commit: typeof saveReviewedOpenAiVoicePair;
    readonly covered?: typeof voicePairCovered;
  };
  readonly calendar: ProviderSelectionStore;
  readonly calendarOption: typeof createCalendarDecisionsOption;
  readonly saveConsent: typeof saveModelSettingsConsent;
  readonly prepareJointCalendarReview?: (
    ...input: [
      ...Parameters<typeof prepareJointCalendarReview>,
      ProviderSelectionStore,
    ]
  ) => ReturnType<typeof prepareJointCalendarReview>;
  /** The meal photo part of the Conversation consent, when this model would get them. */
  readonly reviewMealPhotos?: (
    option: ProviderSelectionOption,
    store: ProviderSelectionStore,
  ) => Promise<MealPhotoReview | null>;
  /** What the saved models of the other sections still send out, for one consent. */
  readonly remainingConsents?: (
    input: RemainingConsentsInput,
    store?: object,
  ) => Promise<readonly ConsentPart[]>;
  readonly reuseApproval?: (
    input: Omit<Parameters<typeof alreadyApprovedModelSettings>[0], 'services'>,
    store: ProviderSelectionStore,
  ) => Promise<boolean>;
  /** What this consent adds to the one already stored for the same Conversation model. */
  readonly addedToStoredConsent?: (
    option: ProviderSelectionOption,
    signal: AbortSignal,
    store: ProviderSelectionStore,
  ) => Promise<readonly DisclosureKind[]>;
}

const commonVoicePair: NonNullable<ModelSettingsServices['voicePair']> = {
  runtimeAvailable: true,
  commit: (...args) => {
    const { saveReviewedOpenAiVoicePair: save } =
      require('../../voiceSettings/saveReviewedOpenAiVoicePair') as typeof import('../../voiceSettings/saveReviewedOpenAiVoicePair');
    return save(...args);
  },
  covered: (...args) => {
    const { voicePairCovered: covered } =
      require('../../voiceSettings/voicePairConsentPart') as typeof import('../../voiceSettings/voicePairConsentPart');
    return covered(...args);
  },
};

// A scoped synthetic native host can still provide isolated stores/capabilities.
const productionServices: ModelSettingsServices = {
  voice: voiceSettingsStore,
  get voicePair() {
    const { hasLiveCommonConversationRuntime } =
      require('../../voiceConversation/nativeLiveCommonConversation') as typeof import('../../voiceConversation/nativeLiveCommonConversation');
    return hasLiveCommonConversationRuntime() ? commonVoicePair : undefined;
  },
  calendar: calendarModelStore,
  calendarOption: createCalendarDecisionsOption,
  saveConsent: saveModelSettingsConsent,
  prepareJointCalendarReview: (option, search, signal, current, store) =>
    store === providerSelectionStore
      ? prepareJointCalendarReview(option, search, signal, current)
      : Promise.resolve(null),
  reviewMealPhotos: async (option, store) => {
    if (store !== providerSelectionStore) return null;
    const { reviewMealPhotosForOption } =
      require('../../diet/mealPhotoSettingsConsent') as typeof import('../../diet/mealPhotoSettingsConsent');
    return reviewMealPhotosForOption('conversation', option);
  },
  remainingConsents: async (input, store) => {
    const { saving } = input;
    // Only the stores of the app hold the settings that the other sections saved.
    const owner =
      saving === 'conversation'
        ? providerSelectionStore
        : saving === 'calendar'
          ? calendarModelStore
          : voiceSettingsStore;
    if (store && store !== owner) return [];
    const { remainingConsents: read } =
      require('./remainingConsents') as typeof import('./remainingConsents');
    return read(input);
  },
  reuseApproval: (input, store) =>
    store ===
    (input.slot === 'calendar' ? calendarModelStore : providerSelectionStore)
      ? alreadyApprovedModelSettings({
          ...input,
          services: productionSettingsConsentReadServices,
        })
      : Promise.resolve(false),
  addedToStoredConsent: async (option, signal, store) =>
    store === providerSelectionStore
      ? ((
          await readMealRecordGrant(
            productionSettingsConsentReadServices,
            { providerId: option.provider.id, modelId: option.modelId },
            signal,
          )
        )?.lacks ?? [])
      : [],
};
export const ModelSettingsServicesContext = createContext(productionServices);
export function useModelSettingsServices() {
  const value = useContext(ModelSettingsServicesContext);
  if (
    !value ||
    typeof value.saveConsent !== 'function' ||
    typeof value.calendarOption !== 'function' ||
    !value.calendar ||
    !value.voice ||
    !['load', 'save', 'clear'].every(
      key => typeof Reflect.get(value.calendar, key) === 'function',
    ) ||
    !['load', 'save', 'accountStatus', 'discoverModels', 'subscribe'].every(
      key => typeof Reflect.get(value.voice, key) === 'function',
    )
  )
    throw new Error('Complete model settings services required');
  return value;
}
