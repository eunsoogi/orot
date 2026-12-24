import type { MultiAgentRunResult } from '@orot/agent-runtime';
import { reportWorkflowOutcome } from '../../providers/diagnostics';

/** Closed codes only: which step refused the answer, never its content. */
export function reportHealthPatternOutcome(
  response: MultiAgentRunResult<unknown>,
) {
  reportWorkflowOutcome(
    'health_pattern',
    response.status,
    'providerErrorCode' in response ? response.providerErrorCode : undefined,
    'reason' in response ? response.reason : undefined,
  );
}
