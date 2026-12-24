import type { MultiAgentExecutionIdentity } from '@orot/agent-runtime';

/** Build the exact categories disclosed for the selected workflow and its enabled tools. */
export function evidenceConsentScope(input: {
  readonly purpose:
    'symptom_summary' | 'disease_hypotheses' | 'record_conversation';
  readonly generatedArtifacts: boolean;
  readonly external: boolean;
  readonly publicWeb: boolean;
  readonly photo?: boolean;
}) {
  return {
    purpose: input.purpose,
    dataCategories: [
      'health_records',
      'reviewed_memory',
      'conversation',
      ...(input.generatedArtifacts ? ['generated_artifacts'] : []),
      ...(input.external ? ['medical_literature'] : []),
      ...(input.publicWeb ? ['public_web_results'] : []),
      ...(input.photo ? ['photo_ocr'] : []),
    ],
    policyVersion: input.generatedArtifacts
      ? 'local-artifacts-v1'
      : 'local-records-v1',
  };
}

/** The one scope of the requests that open an ordinary Conversation turn: the
 * combined template choice, the opening and its review. They send only the
 * authored text. A saved permission names source kinds, so a request that names
 * none is covered by no permission and never reaches a remote model. */
export const conversationEntryScope = (): Required<
  Pick<MultiAgentExecutionIdentity, 'consentScope' | 'allowedScope'>
> => ({
  consentScope: evidenceConsentScope({
    purpose: 'record_conversation',
    generatedArtifacts: false,
    external: false,
    publicWeb: false,
  }),
  allowedScope: { sourceKinds: ['personal_record', 'reviewed_memory'] },
});
