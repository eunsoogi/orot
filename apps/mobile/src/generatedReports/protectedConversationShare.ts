import { optionalConsentFingerprintModule } from '../agent/execution/consentFingerprint';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import { createBoundReadResultWitness } from '../storage/boundReadResultWitness';
import { catalogRowOwner, selectedRecentSummary } from './catalogRowOwner';
import {
  conversationShareNative,
  type ShareResult,
} from './conversationShareNative';
import { isConversationMaterialKind } from './conversationMaterialKind';
import { conversationShareRevision } from './recentConversationTapRevision';
import { validateSharedConversation } from './validateSharedConversation';
import type { GeneratedReportRow } from './types';

/** An offer is metadata only. No protected content read or native request
 * until the real row's action is explicitly activated. */
export function canShareConversationReport(row: GeneratedReportRow) {
  try {
    const database = selectedRecentSummary(row)?.database;
    return Boolean(
      database &&
      conversationShareRevision(row) &&
      catalogRowOwner(row)?.() &&
      currentCanonicalEvidenceOwner() === database &&
      bindLocalProtectedDataGeneration() &&
      typeof optionalConsentFingerprintModule()?.sha256 === 'function' &&
      conversationShareNative(),
    );
  } catch {
    return false;
  }
}

/** The native owner brackets strict JS evidence validation with its own
 * committed SQLite observations. Any intervening writer retires this try. */
export async function shareConversationReport(
  row: GeneratedReportRow,
  anchor: string,
  controller: AbortController,
  current: () => boolean,
): Promise<ShareResult> {
  if (!isConversationMaterialKind(row.kind)) return 'unavailable';
  const revision = conversationShareRevision(row);
  const database = selectedRecentSummary(row)?.database;
  const native = conversationShareNative();
  const generation = bindLocalProtectedDataGeneration();
  const protection = createNativeProtectedDataWitness();
  if (!revision || !database || !native || !protection || !generation)
    return 'unavailable';
  const owns = () =>
    !controller.signal.aborted &&
    protection.isForeground() &&
    current() &&
    conversationShareRevision(row) === revision &&
    catalogRowOwner(row)?.() === true &&
    currentCanonicalEvidenceOwner() === database &&
    conversationShareNative() === native;
  if (!owns()) return 'unavailable';
  const witness = createBoundReadResultWitness(database, owns, {
    requireSettledOwner: true,
  });
  if (!witness) return 'unavailable';
  let token: string | null = null;
  const retire = () => {
    const issued = token;
    token = null;
    if (!issued) return;
    try {
      native.retire(issued);
    } catch {
      // Never prevent a pending database mutation from retiring this offer.
    }
  };
  const unwatch = witness.beforeRetire(() => controller.abort());
  let stopProtection: (() => void) | undefined;
  let phase: ReturnType<typeof subscribeToAppStateChanges> | undefined;
  controller.signal.addEventListener('abort', retire, { once: true });
  try {
    stopProtection = protection.subscribeToLoss(() => controller.abort());
    phase = subscribeToAppStateChanges(state => {
      if (state !== 'active') controller.abort();
    });
    if (!unwatch || !witness.current()) return 'unavailable';
    token = await native.prepare({
      anchor,
      id: row.id,
      kind: row.kind,
      createdAt: row.createdAt,
      ...revision,
    });
    if (!token || !witness.current()) return 'unavailable';
    if (!(await generation(witness.current)) || !witness.current())
      return 'unavailable';
    const digest = await validateSharedConversation(
      database,
      row,
      revision,
      witness,
    );
    if (
      !digest ||
      !token ||
      !witness.current() ||
      !(await generation(witness.current)) ||
      !witness.current()
    )
      return 'unavailable';
    const result = await native.present(token, digest);
    return result === 'completed' || result === 'cancelled'
      ? result
      : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    controller.signal.removeEventListener('abort', retire);
    retire();
    phase?.remove();
    stopProtection?.();
    unwatch?.();
    witness.dispose();
  }
}
