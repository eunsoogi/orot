import type { PrivateOutcome } from './runtimeContext';
import type { ProviderErrorCode } from '@orot/model-runtime';
import type { MultiAgentCheckpointState } from './contracts';
import type { EvidenceCoverage, EvidenceReference } from './evidenceContracts';
import type { MultiAgentPausedResult } from './workflowPause';

export type ProviderStopObservation =
  'not_started' | 'iterator_return_requested' | 'underlying_call_unconfirmed';
export type MultiAgentRunResult<TResult> =
  | MultiAgentPausedResult
  | {
      readonly status: 'result';
      readonly value: TResult;
      readonly citations: readonly EvidenceReference[];
      readonly coverage: readonly EvidenceCoverage[];
      readonly checkpoint: MultiAgentCheckpointState;
      readonly partialEvidence?: true;
    }
  | {
      readonly status: 'needs_clarification';
      readonly reason: string;
      readonly clarification?: 'recording_selector_required';
      readonly message?: string;
      readonly providerErrorCode?: ProviderErrorCode;
      readonly coverage?: readonly EvidenceCoverage[];
      readonly checkpoint: MultiAgentCheckpointState;
    }
  | {
      readonly status:
        | 'unavailable'
        | 'invalid_output'
        | 'budget_exceeded'
        | 'consent_required'
        | 'stale_evidence';
      readonly reason: string;
      readonly providerErrorCode?: ProviderErrorCode;
      /** A provider emitted text before failing; no partial content is retained. */
      readonly partialStream?: true;
      readonly coverage?: readonly EvidenceCoverage[];
      readonly checkpoint: MultiAgentCheckpointState;
    }
  | {
      readonly status: 'cancelled';
      readonly providerStop: ProviderStopObservation;
      readonly downstreamDispatchStopped: true;
      readonly checkpoint: MultiAgentCheckpointState;
    };

/** Project terminal results and cancellation consistently for the public graph boundary. */
export function publicResult<TResult>(
  outcome: PrivateOutcome<TResult>,
  coverage: readonly EvidenceCoverage[],
  checkpoint: MultiAgentCheckpointState,
): MultiAgentRunResult<TResult> {
  if (outcome.status === 'result') return { ...outcome, coverage, checkpoint };
  if (outcome.status === 'cancelled')
    return { ...outcome, downstreamDispatchStopped: true, checkpoint };
  return { ...outcome, checkpoint };
}

export function failureResult<TResult>(
  outcome: PrivateOutcome<TResult>,
  checkpoint: MultiAgentCheckpointState,
): MultiAgentRunResult<TResult> {
  if (outcome.status === 'result') return { ...outcome, coverage: [], checkpoint };
  if (outcome.status === 'cancelled')
    return { ...outcome, downstreamDispatchStopped: true, checkpoint };
  return { ...outcome, checkpoint };
}
