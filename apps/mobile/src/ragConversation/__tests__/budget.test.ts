import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import { executionOptions } from '../../aiFeatures/integration/featureServiceExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createExternalConversationEvidence } from '../../aiFeatures/integration/externalConversationEvidence';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { RAG_CONVERSATION_BUDGET } from '../budget';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';

test('shipping workflows use unbounded execution while retaining a retrieval page size', () => {
  const option = createAppleSelectionOption('available', 4096);
  const input = {
    selected: {
      status: 'ready' as const,
      option,
      provider: option.provider,
      modelId: option.modelId,
      selection: { providerId: option.provider.id, modelId: option.modelId },
      recipient: 'on-device',
      remoteProcessing: false,
    },
    operationRunId: 'budget-test',
    consentPurpose: 'record_conversation' as const,
    consent: { authorize: async () => 'authorized' as const },
    registry: new LocalEvidenceReferenceRegistry(),
    tools: [],
  };
  const external = createExternalConversationEvidence(
    { search: async () => ({ status: 'empty' }) },
    input.consent,
  );
  expect(executionOptions(input).execution.budget).toEqual({
    ...EVIDENCE_WORKFLOW_BUDGET,
    maxAccumulatedEvidenceItems: null,
  });
  expect(executionOptions({ ...input, external }).execution.budget).toEqual({
    ...RAG_CONVERSATION_BUDGET,
    maxAccumulatedEvidenceItems: null,
  });
  // Analysis uses the same call policy but reserves output within the model window.
  for (const consentPurpose of [
    'symptom_summary',
    'disease_hypotheses',
  ] as const) {
    expect(
      executionOptions({ ...input, consentPurpose }).execution.budget,
    ).toEqual({
      ...EVIDENCE_WORKFLOW_BUDGET,
      contextProfile: 'analysis_8k',
      contextWindowTokens: 4096,
      maxOutputTokens: 1024,
    });
  }
  expect(RAG_CONVERSATION_BUDGET).toEqual({
    ...DEFAULT_MULTI_AGENT_BUDGET,
    executionLimits: 'unbounded',
    maxAccumulatedEvidenceItems: null,
    timeoutMs: null,
    maxModelRequestBytes: null,
  });
});
