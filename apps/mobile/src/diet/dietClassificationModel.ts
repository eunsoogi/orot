import { resolveFeaturePhotoInput } from '../aiFeatures/integration/featurePhotoInput';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { calendarModelStore } from '../calendarModelSettings/calendarModelStore';
import { resolveCalendarModel } from '../calendarModelSettings/resolveCalendarModel';
import { KeychainProviderSelectionStore } from '../providers/selection/keychainSelectionStore';
import type { ProviderSelectionOption } from '../providers/selection/types';
import { imageInputPort } from '../providers/imageInputPort';

export const dietClassificationModelStore = new KeychainProviderSelectionStore(
  'com.orot.mobile.diet-classification-selection.v1',
);

/** Only photo-capable routes can be selected. The live adapter rechecks model
 * availability and the original day-photo grant again at send time. */
export function dietClassificationOption(option: ProviderSelectionOption) {
  if (option.availability.status !== 'available') return false;
  const imagePort = imageInputPort(option.provider, option.recipient ?? '');
  return imagePort?.port.model === option.modelId;
}

/** Earlier installs used Calendar selection for the day classifier. Keep that
 * effective choice until a distinct override is saved; never copy a grant. */
export async function loadDietClassificationSelection() {
  const current = dietClassificationModelStore.liveWitness();
  if (!current) throw new Error('Diet classification selection unavailable');
  const saved =
    (await dietClassificationModelStore.loadStrict()) ??
    (await calendarModelStore.loadStrict());
  if (!current()) throw new Error('Diet classification selection changed');
  return saved;
}

export async function resolveDietClassificationPhoto() {
  const dietCurrent = dietClassificationModelStore.liveWitness();
  if (!dietCurrent) return { status: 'unavailable' } as const;
  try {
    const override = await dietClassificationModelStore.loadStrict();
    if (!dietCurrent()) return { status: 'unavailable' } as const;
    const calendarCurrent = override
      ? undefined
      : calendarModelStore.liveWitness();
    const current = () =>
      dietCurrent() && (override ? true : calendarCurrent?.() === true);
    if (!current()) return { status: 'unavailable' } as const;
    const selected = await (override
      ? resolveSelectedAiProvider({
          selectionStore: dietClassificationModelStore,
        })
      : resolveCalendarModel());
    if (!current()) return { status: 'unavailable' } as const;
    const photo = await resolveFeaturePhotoInput(selected);
    if (!current()) return { status: 'unavailable' } as const;
    return photo.status === 'supported'
      ? {
          ...photo,
          send: (input: Parameters<typeof photo.send>[0]) =>
            photo.send({
              ...input,
              isCurrent: () => current() && input.isCurrent(),
            }),
        }
      : photo;
  } catch {
    return { status: 'unavailable' } as const;
  }
}
