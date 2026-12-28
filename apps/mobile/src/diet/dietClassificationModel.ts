import { requiresClassificationReselection } from '../providers/selection/classificationRoutePolicy';
import { calendarModelStore } from '../calendarModelSettings/calendarModelStore';
import { isLegacyLocalClassificationOption } from '../providers/selection/featurePhotoSelectionPolicy';
import { resolveFeaturePhotoInput } from '../aiFeatures/integration/featurePhotoInput';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { KeychainProviderSelectionStore } from '../providers/selection/keychainSelectionStore';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';
import { imageInputPort } from '../providers/imageInputPort';
import { isCalendarDecisionsProvider } from '../providers/calendarDecisions/calendarDecisionsIdentity';
import {
  isMealPhotoDecisionsOption,
  resolveMealPhotoDecisions,
} from '../providers/calendarDecisions/mealPhotoDecisionsAdapter';

import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';
import {
  isCatalogDietDecisionsOption,
  resolveCatalogDietDecisions,
} from '../providers/apiKey/closedDecisions/dietPhotoAdapter';

export const dietClassificationModelStore = new KeychainProviderSelectionStore(
  'com.orot.mobile.diet-classification-selection.v1',
);

/** Only photo-capable routes can be selected. The live adapter rechecks model
 * availability and the original day-photo grant again at send time. */
export function dietClassificationOption(option: ProviderSelectionOption) {
  if (
    option.availability.status !== 'available' ||
    requiresClassificationReselection(option.provider.id, option.modelId)
  )
    return false;
  if (isCalendarDecisionsProvider(option.provider.id))
    return isMealPhotoDecisionsOption(option);
  if (isCatalogDecisionsModel(option.provider.id, option.modelId))
    return isCatalogDietDecisionsOption(option);
  const imagePort = imageInputPort(option.provider, option.recipient ?? '');
  return imagePort?.port.model === option.modelId;
}

type OwnedDietSelection = {
  readonly selected: ProviderSelection | null;
  readonly legacyLocal: boolean;
  readonly owns: () => boolean;
};

/** Diet has never exposed a clear operation. Only the exact formerly effective
 * local model may bridge a truly absent Diet slot; never inherit an external
 * destination or write a new choice or grant. Keep both owners live for this read. */
async function readOwnedDietSelection(): Promise<OwnedDietSelection> {
  const dietCurrent = dietClassificationModelStore.liveWitness();
  if (!dietCurrent)
    throw new Error('Diet classification selection unavailable');
  const explicit = await dietClassificationModelStore.loadStrict();
  if (!dietCurrent()) throw new Error('Diet classification selection changed');
  if (explicit)
    return { selected: explicit, legacyLocal: false, owns: dietCurrent };

  try {
    const calendarCurrent = calendarModelStore.liveWitness();
    if (calendarCurrent) {
      const legacy = await calendarModelStore.loadStrict();
      const owns = () => dietCurrent() && calendarCurrent();
      if (owns() && isLegacyLocalClassificationOption(legacy))
        return { selected: legacy, legacyLocal: true, owns };
    }
  } catch {
    // Unavailable Calendar state cannot seed Diet or disable its Settings picker.
  }
  if (!dietCurrent()) throw new Error('Diet classification selection changed');
  return { selected: null, legacyLocal: false, owns: dietCurrent };
}

export async function loadDietClassificationSelection() {
  const choice = await readOwnedDietSelection();
  if (!choice.owns()) throw new Error('Diet classification selection changed');
  return choice.selected;
}

export async function resolveDietClassificationPhoto() {
  try {
    const { selected, owns, legacyLocal } = await readOwnedDietSelection();
    if (!owns()) return { status: 'unavailable' } as const;
    if (
      !selected ||
      requiresClassificationReselection(selected.providerId, selected.modelId)
    )
      return { status: 'unselected' } as const;
    if (isCalendarDecisionsProvider(selected.providerId))
      return await resolveMealPhotoDecisions(selected, owns);
    if (isCatalogDecisionsModel(selected.providerId, selected.modelId))
      return await resolveCatalogDietDecisions(selected, owns);
    const noWrite = async (): Promise<never> => {
      throw new Error('Legacy Diet choice is read-only');
    };
    const resolved = await resolveSelectedAiProvider({
      // A photo request sizes nothing from the model's window.
      allowPendingContext: true,
      selectionStore: legacyLocal
        ? { load: async () => selected, save: noWrite, clear: noWrite }
        : dietClassificationModelStore,
    });
    if (
      !owns() ||
      (resolved.status === 'ready' &&
        (resolved.selection.providerId !== selected.providerId ||
          resolved.selection.modelId !== selected.modelId))
    )
      return { status: 'unavailable' } as const;
    const photo = await resolveFeaturePhotoInput(resolved);
    if (
      !owns() ||
      (legacyLocal &&
        photo.status === 'supported' &&
        photo.destination !== 'on-device')
    )
      return { status: 'unavailable' } as const;
    return photo.status === 'supported'
      ? {
          ...photo,
          send: (input: Parameters<typeof photo.send>[0]) =>
            photo.send({
              ...input,
              isCurrent: () => owns() && input.isCurrent(),
            }),
        }
      : photo;
  } catch {
    return { status: 'unavailable' } as const;
  }
}
