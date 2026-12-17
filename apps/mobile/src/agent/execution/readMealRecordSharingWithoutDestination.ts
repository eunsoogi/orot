import { isLegacyLocalClassificationOption } from '../../providers/selection/featurePhotoSelectionPolicy';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { canReuseConsent, consentRevision } from './consentRevision';

/** Only positive protected-data and strict saved-choice reads can prove that
 * there is no external recipient. Locked, malformed and rotating owners are unknown. */
export async function readMealRecordSharingWithoutDestination(
  signal: AbortSignal,
  selection: Pick<
    typeof providerSelectionStore,
    'liveWitness' | 'loadStrict'
  > = providerSelectionStore,
  protection: {
    confirmAvailable(): Promise<boolean>;
  } | null = createNativeProtectedDataWitness(),
) {
  const live = selection.liveWitness();
  const revision = consentRevision();
  const current = () =>
    !signal.aborted &&
    live?.() === true &&
    canReuseConsent() &&
    consentRevision() === revision;
  try {
    if (!current() || !(await protection?.confirmAvailable()) || !current())
      return null;
    const saved = await selection.loadStrict();
    if (saved && !isLegacyLocalClassificationOption(saved)) return null;
    return current() && (await protection?.confirmAvailable()) && current()
      ? { enabled: saved !== null, current }
      : null;
  } catch {
    return null;
  }
}
