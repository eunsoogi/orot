import {
  loadMenuResponsesOptions,
  isMenuResponsesOption,
} from '../providers/openAiResponses/openAiResponsesMenuAdapter';
import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
} from '../providers/openAiResponses/openAiResponsesIdentity';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { imageInputPort } from '../providers/imageInputPort';
import {
  KeychainProviderSelectionStore,
  providerSelectionStore,
} from '../providers/selection/keychainSelectionStore';
import type { ProviderSelectionOption } from '../providers/selection/types';

export const mealMenuClassificationModelStore =
  new KeychainProviderSelectionStore(
    'com.orot.mobile.meal-menu-classification-selection.v1',
  );

/** The menu workflow requires the exact existing free-form image port. */
export function mealMenuClassificationOption(option: ProviderSelectionOption) {
  if (option.availability.status !== 'available') return false;
  if (
    option.provider.id === OPENAI_RESPONSES_PROVIDER_ID &&
    !isMenuResponsesOption(option)
  )
    return false;
  const route = imageInputPort(option.provider, option.recipient ?? '');
  return (
    route?.port.model === option.modelId &&
    (route?.port.destination === 'on-device'
      ? option.privacyBoundary === 'on-device'
      : option.privacyBoundary === 'selected-context-remote')
  );
}

/** Existing installs used Conversation for menu lookup. A readable empty slot
 * keeps that behavior without writing a duplicate selection or any consent. */
function captureMenuSelection() {
  const menu = mealMenuClassificationModelStore.liveWitness();
  let active: (() => boolean) | undefined = menu ?? undefined;
  return {
    current: () => active?.() === true,
    async load() {
      if (!menu?.()) throw new Error('Menu selection is unavailable.');
      const override = await mealMenuClassificationModelStore.loadStrict();
      if (!menu()) throw new Error('Menu selection changed.');
      if (override)
        return { saved: override, store: mealMenuClassificationModelStore };
      const conversation = providerSelectionStore.liveWitness();
      active = () => menu() && conversation?.() === true;
      if (!active())
        throw new Error('Inherited menu selection is unavailable.');
      const saved = await providerSelectionStore.loadStrict();
      if (!active()) throw new Error('Inherited menu selection changed.');
      return { saved, store: providerSelectionStore };
    },
  };
}

export async function loadMealMenuClassificationSelection() {
  return (await captureMenuSelection().load()).saved;
}

/** Bind an in-flight menu request to only the effective selection’s owner. */
export function captureMealMenuModel() {
  const selection = captureMenuSelection();
  return {
    current: selection.current,
    async resolveSelected(): Promise<SelectedAiResolution> {
      const { saved, store } = await selection.load();
      if (!saved) return { status: 'selection-required' } as const;
      if (saved.providerId === OPENAI_RESPONSES_PROVIDER_ID) {
        // An inherited Conversation value is never Menu Responses authority.
        if (store !== mealMenuClassificationModelStore)
          return { status: 'unavailable' };
        const options = await loadMenuResponsesOptions();
        const option = options.find(item => item.modelId === saved.modelId);
        if (!option || !selection.current()) return { status: 'unavailable' };
        return {
          status: 'ready',
          selection: saved,
          option,
          provider: option.provider,
          modelId: option.modelId,
          recipient: OPENAI_RESPONSES_RECIPIENT,
          remoteProcessing: true,
        };
      }
      const result = await resolveSelectedAiProvider({ selectionStore: store });
      return selection.current()
        ? result
        : ({ status: 'unavailable' } as const);
    },
  };
}

/** Conversation is an observation source only while Menu truly inherits it. */
export function subscribeMealMenuSelection(listener: () => void) {
  let active = true;
  const inherited = () => {
    const current = mealMenuClassificationModelStore.liveWitness();
    if (!current) return;
    void mealMenuClassificationModelStore.loadStrict().then(
      saved => {
        if (active && current() && saved === null) listener();
      },
      () => undefined,
    );
  };
  const stopMenu = mealMenuClassificationModelStore.subscribeChanges(
    listener,
    listener,
  );
  const stopConversation = providerSelectionStore.subscribeChanges(
    inherited,
    inherited,
  );
  return () => {
    active = false;
    stopMenu();
    stopConversation();
  };
}
