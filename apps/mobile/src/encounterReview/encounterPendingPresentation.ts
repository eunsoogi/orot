import { subscribeToAppStateChanges } from '../appEntry/appForeground';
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
    (!approval?.aborted || (!receipt && Boolean(result.display))) &&
    result.display?.current() !== false &&
    (!receipt || AppState.currentState !== 'background');
  const withdrawProtectedReview = () => {
    retire();
    receipt?.retire();
  };
  const canAct = () => {
    if (!receipt) return !approval?.aborted;
    if (canPresent() && receipt.confirm()) return true;
    withdrawProtectedReview();
    return false;
  };
  // Pending Apple output belongs to this foreground review. A foreground
  // recheck also catches a native invalidation that arrived without its event.
  const phase = receipt
    ? subscribeToAppStateChanges(state => {
        if (state === 'background') withdrawProtectedReview();
        if (state === 'active') canAct();
      })
    : undefined;
  const approvalRetired = receipt ? retire : retireApproval;
  presentation?.addEventListener('abort', retire, { once: true });
  approval?.addEventListener('abort', approvalRetired, { once: true });
  const clear = subscribeLocalDataClear(retire);
  const deleted = subscribeLocalSourceDeletion((_origin, ids) => {
    if (!ids || ids.has(sourceId)) retire();
  }, 'local');
  return {
    canPresent,
    canAct,
    stop() {
      phase?.remove();
      clear();
      deleted();
      presentation?.removeEventListener('abort', retire);
      approval?.removeEventListener('abort', approvalRetired);
      result.display?.retire();
      receipt?.retire();
    },
  };
}
