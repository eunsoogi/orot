import type { EvidenceReference } from '@orot/agent-runtime';
import type { PersonalSourceLease } from '../../ragConversation/personalToolSourceRoute';
import type {
  ComparableHealthPattern,
  HealthPatternReadOwner,
} from './healthPatternScreenTypes';

/** Give the existing protected detail sheet exactly one comparison citation lease. */
export function openOwnedPatternSource(
  open: ((lease: PersonalSourceLease) => boolean) | null,
  owned: HealthPatternReadOwner | undefined,
  active: () => boolean,
  result: ComparableHealthPattern,
  reference: EvidenceReference,
) {
  if (!open || !active() || !owned || !result.references.includes(reference))
    return;
  const controller = new AbortController();
  const current = () =>
    !controller.signal.aborted &&
    (owned.ownsPresentation?.() ?? !owned.signal.aborted);
  // The in-place sheet owns the tapped source when it covers the origin. A
  // protection or foreground loss parks this specific gesture permanently,
  // without clearing the last displayed presentation.
  let parked = false;
  const stopAuthorization = owned.subscribeAuthorization?.(() => {
    parked = true;
  });
  const canRead = () => current() && !parked && owned.isCurrent();
  const exactSource = {
    reference,
    read: (signal: AbortSignal) =>
      owned.readSource(result, reference, canRead, signal),
  };
  const retire = () => {
    controller.abort();
    stopAuthorization?.();
    owned.signal.removeEventListener('abort', retire);
  };
  owned.signal.addEventListener('abort', retire, { once: true });
  if (
    owned.signal.aborted ||
    !open({
      signal: controller.signal,
      current,
      retire,
      prepare: () => (current() ? exactSource : undefined),
      admit: async () => undefined,
    })
  )
    retire();
}
