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
  const exactSource = {
    reference,
    read: (signal: AbortSignal) =>
      owned.readSource(result, reference, () => current() && active(), signal),
  };
  const retire = () => {
    controller.abort();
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
