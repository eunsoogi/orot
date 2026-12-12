import type { TaskResponderContract } from '@orot/agent-runtime';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { withCanonicalHealthPromptWitness } from '../../providers/canonicalHealthPromptWitness';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

/** Only the final owned summary task may nominate typed rows for Apple wire formatting. */
export function withSummaryHealthPromptWitness<T>(
  task: TaskResponderContract<T>,
  providerId: string | undefined,
  registry: LocalEvidenceReferenceRegistry | undefined,
) {
  return (providerId === APPLE_PROVIDER_ID ||
    providerId === APPLE_PCC_PROVIDER_ID) &&
    registry
    ? withCanonicalHealthPromptWitness(task, item =>
        ownsCanonicalHealthPromptEvidence(registry, item),
      )
    : task;
}
