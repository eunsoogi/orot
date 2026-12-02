import { createContext, useContext, useSyncExternalStore } from 'react';

type RequiredGroup =
  'nextVisit' | 'savedVisitQuestions' | 'dailySummary' | 'ordinary';
type SelectedGroup =
  'ordinary' | 'workoutHeart' | 'healthSummary' | 'possibility';
export type StartupOverviewGroup = RequiredGroup | SelectedGroup;
export type StartupOverviewCommittedGroup =
  'ready' | 'verified-empty' | 'unavailable';
export type StartupOverviewFrame = {
  // Only a positively resolved widget selection may skip a selected group.
  // If selection is unavailable, report an explicit rendered group error.
  selection:
    | { state: 'pending' }
    | { state: 'unavailable'; expects: ReadonlySet<SelectedGroup> }
    | { state: 'resolved'; expects: ReadonlySet<SelectedGroup> };
  groups: Partial<Record<StartupOverviewGroup, StartupOverviewCommittedGroup>>;
};

const required: readonly RequiredGroup[] = [
  'nextVisit',
  'savedVisitQuestions',
  'dailySummary',
  // Recent Changes and the ordinary chart state always belong to the page.
  'ordinary',
];

function settled(frame: StartupOverviewFrame) {
  if (!required.every(group => frame.groups[group] !== undefined)) return false;
  if (frame.selection.state === 'pending') return false;
  if (
    frame.selection.state === 'unavailable' &&
    frame.groups.ordinary !== 'unavailable'
  )
    return false;
  return Array.from(frame.selection.expects).every(
    group => frame.groups[group] !== undefined,
  );
}

type Snapshot = 'waiting' | 'settled' | 'bypassed';

/** One startup target and one visible destination per app entry. A frame is
 * a commit receipt, not a promise or a cache hit, and carries no health data. */
export function createStartupOverviewSettlement() {
  let snapshot: Snapshot = 'waiting';
  let owner: symbol | undefined;
  const listeners = new Set<() => void>();
  function finish(value: Exclude<Snapshot, 'waiting'>) {
    if (snapshot !== 'waiting') return;
    snapshot = value;
    owner = undefined;
    listeners.forEach(listener => listener());
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Called only by the exact first stock Overview route after route admission. */
    claim() {
      if (snapshot !== 'waiting' || owner) return;
      const lease = (owner = Symbol());
      return {
        commit(frame: StartupOverviewFrame) {
          if (owner === lease && settled(frame)) finish('settled');
        },
        retire() {
          if (owner === lease) owner = undefined;
        },
      };
    },
    // Initial destination is a deep link or an explicit startup recovery route.
    bypass() {
      finish('bypassed');
    },
  };
}

type StartupOverviewSettlement = ReturnType<
  typeof createStartupOverviewSettlement
>;
export const StartupOverviewSettlementContext = createContext<
  StartupOverviewSettlement | undefined
>(undefined);
const idleRead = () => 'bypassed' as const;
const idleSubscribe = () => () => {};
export function useStartupOverviewSettlement() {
  return useContext(StartupOverviewSettlementContext);
}

/** The animation floor is independent from readiness; neither can replace the other. */
export function useStartupOverviewSplash(
  coordinator: StartupOverviewSettlement | undefined,
  holdingMinimum: boolean,
) {
  const state = useSyncExternalStore(
    coordinator?.subscribe ?? idleSubscribe,
    coordinator?.getSnapshot ?? idleRead,
  );
  return holdingMinimum || state === 'waiting';
}
