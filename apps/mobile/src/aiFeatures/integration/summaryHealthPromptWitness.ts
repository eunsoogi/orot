import type { TaskResponderContract } from '@orot/agent-runtime';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import { withCanonicalHealthPromptWitness } from '../../providers/canonicalHealthPromptWitness';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

/** Only the final owned summary task may nominate typed rows for an opted-in serializer. */
export function withSummaryHealthPromptWitness<T>(
  task: TaskResponderContract<T>,
  option: ProviderSelectionOption,
  registry: LocalEvidenceReferenceRegistry | undefined,
) {
  return option.provider.capabilities.canonicalHealthPrompt === true && registry
    ? withCanonicalHealthPromptWitness(task, item =>
        ownsCanonicalHealthPromptEvidence(registry, item),
      )
    : task;
}
