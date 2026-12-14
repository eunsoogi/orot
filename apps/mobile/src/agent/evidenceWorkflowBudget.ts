import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';

/** Interactive work ends on completion, cancellation or a real provider/OS boundary, not a local quota. */
export const EVIDENCE_WORKFLOW_BUDGET = {
  ...DEFAULT_MULTI_AGENT_BUDGET,
  executionLimits: 'unbounded',
  timeoutMs: null,
  maxModelRequestBytes: null,
  maxAccumulatedEvidenceItems: null,
} as const;

/** Give analysis tasks a context envelope without changing their allowed data or call policy. */
export const analysisWorkflowBudget = (option: {
  readonly contextWindowTokens?: number;
  readonly nativeContextAdmission?: true;
}) =>
  ({
    ...EVIDENCE_WORKFLOW_BUDGET,
    contextProfile: 'analysis_8k',
    maxOutputTokens: 1024,
    ...(option.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: option.contextWindowTokens }),
    ...(option.nativeContextAdmission === true
      ? { nativeContextAdmission: true as const }
      : {}),
  }) as const;
