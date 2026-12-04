import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { EncounterCandidate, EncounterPending } from '@orot/agent-runtime';
import type { ReviewResult } from './controller';

export interface ReviewState {
  status: ReviewResult['status'] | 'loading' | 'running' | 'saving';
  pending?: EncounterPending;
  completedBatches?: number;
  approvalRetired?: boolean;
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
  sourceId: string,
  retire: () => void,
  retireApproval: () => void,
) {
  const approval = result.retireSignal;
  const presentation = result.display?.signal;
  presentation?.addEventListener('abort', retire, { once: true });
  approval?.addEventListener('abort', retireApproval, { once: true });
  const clear = subscribeLocalDataClear(retire);
  const deleted = subscribeLocalSourceDeletion((_origin, ids) => {
    if (!ids || ids.has(sourceId)) retire();
  }, 'local');
  return {
    canPresent: () =>
      !presentation?.aborted &&
      (!approval?.aborted || Boolean(result.display)) &&
      (result.display?.current() ?? result.canPresent?.()) !== false,
    canAct: () => !approval?.aborted && result.canPresent?.() !== false,
    stop() {
      clear();
      deleted();
      presentation?.removeEventListener('abort', retire);
      approval?.removeEventListener('abort', retireApproval);
      result.display?.retire();
    },
  };
}
