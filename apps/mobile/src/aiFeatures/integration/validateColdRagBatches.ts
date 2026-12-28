import {
  validateColdObservationPolicy,
  type RecoveredPeriodObserver,
} from './coldObservationPolicy';
import { requireCurrentHealthMaterial } from './currentHealthMaterial';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  validateEvidenceBatch,
  type EvidenceBatch,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { stableJson } from './evidenceUtils';

/** Every protected batch must still satisfy current scope/budget and exact provenance before claim. */
export async function validateColdRagBatches(
  batches: readonly EvidenceBatch[],
  options: MultiAgentWorkflowOptions<unknown>,
  external: ReturnType<typeof conversationExternalEvidence>,
  signal: AbortSignal,
  registry: LocalEvidenceReferenceRegistry,
  recoveredPeriod: RecoveredPeriodObserver = requireCurrentHealthMaterial,
) {
  await validateColdObservationPolicy(
    [
      ...(options.initialEvidence ? [options.initialEvidence] : []),
      ...batches,
    ].flatMap(batch => batch.items),
    registry,
    signal,
    recoveredPeriod,
  );
  const references = batches.flatMap(batch => batch.items.map(referenceOnly));
  if (
    batches.some((batch, index) =>
      validateEvidenceBatch(
        batch,
        options.execution.allowedScope,
        index === 0
          ? options.execution.budget
          : {
              ...options.execution.budget,
              maxAccumulatedEvidenceItems: undefined,
            },
      ),
    ) ||
    signal.aborted ||
    (references.length &&
      !(await options.revalidateEvidence(references, signal)))
  )
    throw new Error('Cold evidence no longer satisfies current policy.');
  const actual = new Set(
    references
      .filter(ref => ref.sourceKind === 'external_medical')
      .map(stableJson),
  );
  const saved = external.snapshot();
  const admitted = new Set(
    [...saved.literature.references, ...(saved.web?.references ?? [])].map(
      stableJson,
    ),
  );
  if (
    actual.size !== admitted.size ||
    [...actual].some(key => !admitted.has(key))
  )
    throw new Error(
      'Cold external provenance does not match exact retained batches.',
    );
}
