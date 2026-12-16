import type { useOverviewDisplayState } from './useOverviewDisplayState';
import { loadOverviewCompatibilityProjection } from './useOverviewPendingTabRead';
import { AppState } from 'react-native';
import type {
  OverviewReadContinuity,
  OverviewProjectionPublication,
} from '../../storage/overviewReadContinuity';
import {
  overviewClockCurrent,
  type OverviewClockWitness,
} from './overviewDefaultClockWitness';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';

type Snapshot = OverviewProjectionPublication<SelectedOverviewSnapshot>;

/** A stale time projection may refresh ordinary cards on sibling return only.
 * It neither clears the settled display nor restarts the native workout reader. */
export function createOverviewTabClockRefresh(
  signal: AbortSignal,
  current: () => boolean,
  publish: Snapshot,
  publishSleep: ReturnType<typeof useOverviewDisplayState>['publishSleep'],
) {
  let receipt:
    | {
        clock?: OverviewClockWitness | undefined;
        proof: OverviewReadContinuity;
        sleep?: SelectedOverviewSnapshot['sleepCommits'];
        handled: number;
      }
    | undefined;
  let pending: AbortController | undefined;
  const retire = () => {
    pending?.abort();
    receipt?.sleep?.end();
  };
  signal.addEventListener('abort', retire, { once: true });
  const accept = (
    next: SelectedOverviewSnapshot,
    proof?: OverviewReadContinuity,
  ) => {
    if (receipt?.sleep !== next.sleepCommits) receipt?.sleep?.end();
    if (proof?.ownerCurrent?.() === true && (next.clock || next.sleepCommits))
      receipt = {
        clock: next.clock,
        proof,
        sleep: next.sleepCommits,
        handled: 0,
      };
    else {
      next.sleepCommits?.end();
      receipt = undefined;
    }
  };
  const refresh = () => {
    const exact = receipt;
    const now = new Date();
    const owns = () =>
      current() &&
      !signal.aborted &&
      AppState.currentState === 'active' &&
      receipt === exact &&
      exact?.proof.ownerCurrent?.() === true;
    if (pending || !owns() || !exact) return;
    const clockDue = exact.clock && !overviewClockCurrent(exact.clock, now);
    const sleepRevision = exact.sleep?.revision(now.getTime()) ?? 0;
    if (!clockDue && sleepRevision === exact.handled) return;
    const { readIsolatedOverview } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    if (!readIsolatedOverview) return;
    const controller = (pending = new AbortController());
    if (!clockDue) {
      readIsolatedOverview
        .readSleepDisplay(now, controller.signal, owns, (next, proof) => {
          if (
            !next ||
            !owns() ||
            controller.signal.aborted ||
            proof?.ownerCurrent?.() !== true
          )
            return;
          if (exact.sleep?.revision(Date.now()) !== sleepRevision) return;
          exact.handled = sleepRevision;
          publishSleep(next.metric);
        })
        .catch(() => undefined)
        .finally(() => {
          if (pending === controller) pending = undefined;
          if (owns() && exact.sleep?.revision(Date.now()) !== sleepRevision)
            refresh();
        });
      return;
    }
    readIsolatedOverview
      .readCommitted(now, controller.signal, (next, proof, trace) => {
        if (
          !owns() ||
          controller.signal.aborted ||
          proof?.ownerCurrent?.() !== true
        )
          return;
        accept(next, proof);
        publish(next, proof, trace);
      })
      .catch(() => undefined)
      .finally(() => {
        if (pending === controller) pending = undefined;
      });
  };
  return {
    accept,
    onReturn(mayPublish: () => boolean) {
      if (!mayPublish()) return false;
      refresh();
      return true;
    },
  };
}

export function overviewMetricReaders(first: boolean, quiet: boolean) {
  const { readIsolatedOverview: read, openLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  return {
    read: (first ? read?.readInitial : quiet && read?.readCommitted) || read,
    compatibility: (now: Date, signal: AbortSignal) =>
      loadOverviewCompatibilityProjection(
        openLocalAgentMemoryDatabase,
        now,
        signal,
      ),
  };
}

export function overviewDisplayFacet(
  display: ReturnType<typeof useOverviewDisplayState>,
) {
  return {
    selection: display.selection,
    ...(display.widgets ? { widgets: display.widgets } : {}),
    metrics: display.metrics,
    ...(display.traceAttempt ? { traceAttempt: display.traceAttempt } : {}),
    ...(display.stepsStatus ? { stepsStatus: display.stepsStatus } : {}),
    quantityTruncated: display.quantityTruncated,
    ...(display.bloodPressureEmpty
      ? { bloodPressureEmpty: display.bloodPressureEmpty }
      : {}),
    state: display.state,
    ...(display.heart ? { heart: display.heart } : {}),
    save: display.save,
    ...display.workoutRecovery,
  };
}
