import { scopedVisitHealthItemBinding } from './scopedVisitHealthItem';
import { scopedHealthProofForAlias } from './scopedHealthAliasBinding';
import type { AiFeatureServices } from './featureServices';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import { operationRunId } from './featureRunIdentity';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { parseConversationLocator } from '../../agent/visitQuestions/conversationEvidence';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';

/** Tool metadata gets bounded opaque identities while source reads validate the original evidence. */
export function createConversationVisitToolSource(
  registry: LocalEvidenceReferenceRegistry,
  register: AiFeatureServices['registerVisitQuestionSource'],
) {
  return (
    reference: VisitQuestionEvidenceItem,
    validate: (signal: AbortSignal) => Promise<boolean>,
  ) => {
    if (registry.resolve(reference)) {
      const binding = scopedVisitHealthItemBinding(reference);
      if (
        !binding ||
        scopedHealthProofForAlias(registry, reference) === binding
      )
        return reference;
      throw new Error('The original Visit health alias has a different owner.');
    }
    const identity = referenceOnly(reference);
    // Generated parents and Visit meal/photo citations have a durable ID/revision contract.
    // The registry still aliases these for runtime events; rewriting the private original breaks retention.
    if (
      identity.sourceKind === 'generated_artifact' ||
      parseConversationLocator(identity.locator)
    )
      return register(reference, validate, identity);
    const token = operationRunId();
    const period = parseHealthContextScope(identity.locator);
    const durable = {
      ...identity,
      sourceId: `visit-source-${token}`,
      evidenceId: `visit-evidence-${token}`,
      sourceRevision: period
        ? identity.sourceRevision
        : `visit-revision-${token}`,
      evidenceRevision: period
        ? identity.evidenceRevision
        : `visit-revision-${token}`,
    };
    return register(reference, validate, durable);
  };
}
