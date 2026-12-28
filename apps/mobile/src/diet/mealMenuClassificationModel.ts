import {
  allowsMenuPhotoSelection,
  resolveScopedMenuPhotoSelection,
} from '../providers/selection/featurePhotoSelectionPolicy';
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
  if (!allowsMenuPhotoSelection(option)) return false;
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
      const scoped = await resolveScopedMenuPhotoSelection(
        saved,
        store === mealMenuClassificationModelStore,
        selection.current,
      );
      if (!selection.current()) return { status: 'unavailable' };
      if (scoped) return scoped;
      const result = await resolveSelectedAiProvider({
        // A menu photo request sizes nothing from the model's window.
        allowPendingContext: true,
        selectionStore: store,
      });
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
    mealMenuClassificationModelStore.loadStrict().then(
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
