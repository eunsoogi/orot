import type { useOverviewDisplayState } from './useOverviewDisplayState';
import { AppState } from 'react-native';
import type {
  OverviewReadContinuity,
  OverviewProjectionPublication,
} from '../../storage/overviewReadContinuity';
import {
  overviewClockCurrent,
  overviewClockWindowCurrent,
  type OverviewClockWitness,
} from './overviewDefaultClockWitness';
import {
  dueOverviewPointClocks,
  overviewPointScopes,
  overviewPointClockField,
} from './overviewPointClocks';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';

type Snapshot = OverviewProjectionPublication<SelectedOverviewSnapshot>;

/** A stale time projection may refresh ordinary cards on sibling return only.
 * It neither clears the settled display nor restarts the native workout reader. */
export function createOverviewTabClockRefresh(
  signal: AbortSignal,
  current: () => boolean,
  publish: Snapshot,
  publishLocalMetric: ReturnType<
    typeof useOverviewDisplayState
  >['publishLocalMetric'],
) {
  let receipt:
    | {
        clock?: OverviewClockWitness | undefined;
        recoveredPointEdges: Partial<
          Record<keyof typeof overviewPointClockField, number>
        >;
        proof: OverviewReadContinuity;
        sleep?: SelectedOverviewSnapshot['sleepCommits'];
        handled: number;
        points: SelectedOverviewSnapshot['pointCommits'];
        handledPoints: Partial<
          Record<keyof typeof overviewPointClockField, number>
        >;
        selection: SelectedOverviewSnapshot['selection'];
        selectionWitness?: string | null | undefined;
        stepsScope?: string | undefined;
      }
    | undefined;
  let pending: AbortController | undefined;
  const retire = () => {
    pending?.abort();
    receipt?.sleep?.end();
    receipt?.points?.end();
  };
  signal.addEventListener('abort', retire, { once: true });
  const accept = (
    next: SelectedOverviewSnapshot,
    proof?: OverviewReadContinuity,
  ) => {
    if (receipt?.sleep !== next.sleepCommits) receipt?.sleep?.end();
    if (receipt?.points !== next.pointCommits) receipt?.points?.end();
    if (proof?.ownerCurrent?.() === true)
      receipt = {
        clock: next.clock,
        recoveredPointEdges: {},
        proof,
        sleep: next.sleepCommits,
        handled: 0,
        points: next.pointCommits,
        handledPoints: {},
        selection: next.selection,
        selectionWitness: next.workoutChoiceWitness,
        stepsScope: next.stepsScope,
      };
    else {
      next.sleepCommits?.end();
      next.pointCommits?.end();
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
    const timeDue = exact.clock
      ? dueOverviewPointClocks(exact.clock, now)
      : overviewPointScopes.filter(
          point =>
            now.getTime() >= (exact.recoveredPointEdges[point] ?? Infinity),
        );
    const dirty = (point: (typeof overviewPointScopes)[number]) =>
      point !== 'workouts' &&
      (exact.points?.revision(point) ?? 0) !==
        (exact.handledPoints[point] ?? 0);
    const due = overviewPointScopes.filter(
      point =>
        exact.selection.includes(point) &&
        (point !== 'steps' || exact.stepsScope !== undefined) &&
        (timeDue.includes(point) || dirty(point)),
    );
    if (!clockDue && !due.length && sleepRevision === exact.handled) return;
    const { readIsolatedOverview } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    if (!readIsolatedOverview) return;
    const controller = (pending = new AbortController());
    const sleepClockDue =
      clockDue &&
      exact.clock?.sleepOnly === true &&
      overviewClockWindowCurrent(exact.clock, now);
    const point = due[0];
    const witness =
      point === 'steps' ? exact.stepsScope : exact.selectionWitness;
    if (point && (!clockDue || sleepClockDue) && witness !== undefined) {
      let committed = false;
      const revision =
        point === 'workouts' ? 0 : (exact.points?.revision(point) ?? 0);
      const sameRevision = () =>
        point === 'workouts' ||
        (exact.points?.revision(point) ?? 0) === revision;
      const read = {
        bloodPressure: readIsolatedOverview.readBloodPressureDisplay,
        bodyMass: readIsolatedOverview.readBodyMassDisplay,
        workouts: readIsolatedOverview.readWorkoutsDisplay,
        steps: readIsolatedOverview.readStepsClockDisplay,
      }[point];
      read(now, controller.signal, owns, witness, (next, proof) => {
        if (
          !next ||
          !owns() ||
          controller.signal.aborted ||
          proof?.ownerCurrent?.() !== true
        )
          return;
        if (!sameRevision()) return;
        committed = true;
        exact.handledPoints[point] = revision;
        if (exact.clock)
          exact.clock = {
            ...exact.clock,
            [overviewPointClockField[point]]: next.next,
          };
        // A successful scoped read may restore this facet's edge, not a shared clock.
        else if (next.next === undefined)
          delete exact.recoveredPointEdges[point];
        else exact.recoveredPointEdges[point] = next.next;
        const empty = 'empty' in next ? next.empty : undefined;
        publishLocalMetric(
          point,
          next.metric,
          empty === 'unpaired' ||
            empty === 'truncated' ||
            empty === 'partial-empty'
            ? empty
            : undefined,
        );
      })
        .catch(() => undefined)
        .finally(() => {
          if (pending === controller) pending = undefined;
          if (
            (committed || !sameRevision()) &&
            owns() &&
            (!sameRevision() ||
              due.length > 1 ||
              sleepClockDue ||
              exact.sleep?.revision(Date.now()) !== sleepRevision)
          )
            refresh();
        });
      return;
    }
    if (!clockDue || sleepClockDue) {
      readIsolatedOverview
        .readSleepDisplay(
          now,
          controller.signal,
          owns,
          (next, proof) => {
            if (
              !next ||
              !owns() ||
              controller.signal.aborted ||
              proof?.ownerCurrent?.() !== true
            )
              return;
            if (exact.sleep?.revision(Date.now()) !== sleepRevision) return;
            exact.handled = sleepRevision;
            if (sleepClockDue || exact.clock?.sleepOnly)
              exact.clock = next.clock && {
                ...next.clock,
                bodyMassValidBefore: exact.clock?.bodyMassValidBefore,
                bloodPressureValidBefore: exact.clock?.bloodPressureValidBefore,
                workoutsValidBefore: exact.clock?.workoutsValidBefore,
                stepsValidBefore: exact.clock?.stepsValidBefore,
              };
            publishLocalMetric('sleep', next.metric);
          },
          exact.clock?.sleepOnly ? exact.selectionWitness : undefined,
        )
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
    onReturn(mayPublish: () => boolean, onOwnerRetired: () => void) {
      if (AppState.currentState !== 'active' || !mayPublish()) return false;
      if (receipt?.proof.ownerCurrent?.() === false) {
        retire();
        receipt = undefined;
        onOwnerRetired();
        return false;
      }
      refresh();
      return true;
    },
  };
}
