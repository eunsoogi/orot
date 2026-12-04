import type { EncounterCandidate, EncounterPending } from '@orot/agent-runtime';
import type { ReviewResult } from './controller';

export interface ReviewState {
  status: ReviewResult['status'] | 'loading' | 'running' | 'saving';
  pending?: EncounterPending;
  completedBatches?: number;
  approvalRetired?: boolean;
  hasIndependentDisplay?: boolean;
  candidates: EncounterCandidate[];
  selected: string[];
}

/** A completed empty checkpoint is history, not an actionable review draft. */
export function hasPendingEncounterCandidates(state: ReviewState) {
  return (
    state.status === 'pending' && (state.pending?.candidates.length ?? 0) > 0
  );
}

type PresentationSource = {
  readonly retireSignal?: AbortSignal;
  readonly canPresent?: () => boolean;
  readonly display?: {
    signal: AbortSignal;
    current: () => boolean;
    retire: () => void;
  };
};

export function watchEncounterPendingPresentation(
  result: PresentationSource,
  retire: () => void,
  retireApproval: () => void,
) {
  const approval = result.retireSignal;
  const presentation = result.display?.signal ?? approval;
  presentation?.addEventListener('abort', retire, { once: true });
  if (result.display)
    approval?.addEventListener('abort', retireApproval, { once: true });
  return {
    canPresent: () =>
      !presentation?.aborted &&
      (result.display?.current() ?? result.canPresent?.()) !== false,
    canAct: () => !approval?.aborted && result.canPresent?.() !== false,
    stop() {
      presentation?.removeEventListener('abort', retire);
      approval?.removeEventListener('abort', retireApproval);
      result.display?.retire();
    },
  };
}
