import { AppState } from 'react-native';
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

type PresentationSource = Extract<ReviewResult, { status: 'pending' }>;

export function watchEncounterPendingPresentation(
  result: PresentationSource,
  sourceId: string,
  retire: () => void,
  retireApproval: () => void,
) {
  const approval = result.retireSignal;
  const presentation = result.display?.signal;
  const receipt = result.protectedReceipt;
  const canPresent = () =>
    !presentation?.aborted &&
    (!approval?.aborted || Boolean(result.display)) &&
    result.display?.current() !== false;
  const admissible = () =>
    canPresent() && !approval?.aborted && (!receipt || receipt.confirm());
  // A completed review belongs to the selected transcript. The native
  // receipt authorizes a gesture, not an already mounted edit buffer.
  const canAct = () => {
    if (
      AppState.currentState === 'background' ||
      AppState.currentState === 'inactive'
    )
      return false;
    if (admissible()) return true;
    if (!canPresent()) retire();
    else retireApproval();
    return false;
  };
  const approvalRetired = () => {
    if (!receipt) retireApproval();
    else if (!result.display) retire();
  };
  presentation?.addEventListener('abort', retire, { once: true });
  approval?.addEventListener('abort', approvalRetired, { once: true });
  const clear = subscribeLocalDataClear(retire);
  const deleted = subscribeLocalSourceDeletion((_origin, ids) => {
    if (!ids || ids.has(sourceId)) retire();
  }, 'local');
  return {
    admissible,
    canAct,
    stop() {
      clear();
      deleted();
      presentation?.removeEventListener('abort', retire);
      approval?.removeEventListener('abort', approvalRetired);
      result.display?.retire();
      receipt?.retire();
    },
  };
}
