import type { OverviewComparisonSourceReader } from './overviewComparisonSource';
import { createContext } from 'react';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type {
  NavigationController,
  NavigationRoute,
} from '../../navigation/navigationController';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import type { AppNavigationRoute } from '../appNavigationRoute';
import type { RecentChangesSnapshot } from './overviewRecentChangesSnapshot';

type Route = NavigationRoute<AppNavigationRoute>;
const detail = 'overview-recent-changes';

export function createOverviewRecentChangesRegistration(
  controller: NavigationController<AppNavigationRoute>,
  protect = createNativeProtectedDataWitness,
  readSource: OverviewComparisonSourceReader = (source, signal, current) => {
    const { readIsolatedOverview } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    return readIsolatedOverview.readComparisonSource(source, signal, current);
  },
) {
  const slots = new WeakMap<Route, RecentChangesSnapshot>();
  const listeners = new Set<() => void>();
  let opening: object | undefined;
  let retireCurrent: (() => void) | undefined;
  return {
    get: (route: Route) => slots.get(route),
    readSource,
    current: (route: Route, value: RecentChangesSnapshot) =>
      controller.getSnapshot().currentRoute === route &&
      slots.get(route) === value,
    clear: () => retireCurrent?.(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async open(
      origin: Route,
      value: RecentChangesSnapshot,
      current: () => boolean,
    ) {
      const atOrigin = () =>
        controller.getSnapshot().currentRoute === origin && current();
      if (opening || origin.name !== 'root' || !atOrigin()) return;
      const attempt = {};
      opening = attempt;
      let route: Route | undefined;
      let live = true;
      let signal: AbortSignal | undefined;
      let phase: ReturnType<typeof subscribeToAppStateChanges> | undefined;
      let releaseProtection: (() => void) | undefined;
      const stop: Array<() => void> = [];
      const finishOpening = () => {
        if (opening === attempt) opening = undefined;
        phase?.remove();
        phase = undefined;
        const release = releaseProtection;
        releaseProtection = undefined;
        release?.();
      };
      const retire = () => {
        if (!live) return;
        live = false;
        if (retireCurrent === retire) retireCurrent = undefined;
        finishOpening();
        signal?.removeEventListener('abort', retire);
        for (const dispose of stop.splice(0)) dispose();
        if (route && slots.delete(route)) {
          for (const listener of listeners) listener();
        }
      };
      retireCurrent = retire;
      try {
        const witness = protect();
        if (!witness?.isForeground()) return;
        stop.push(
          subscribeLocalDataClear(retire),
          subscribeLocalSourceDeletion(retire),
        );
        phase = subscribeToAppStateChanges(next => {
          if (!route && next !== 'active') retire();
        });
        releaseProtection = witness.subscribeToLoss(() => {
          // A callback already queued before unsubscribe may arrive after the push.
          if (!route) retire();
        });
        if (
          !live ||
          !(await witness.confirmAvailable()) ||
          !live ||
          !witness.isForeground() ||
          !atOrigin()
        )
          return;
        const pushed = controller.pushOwned(origin.key, detail, candidate => {
          if (!live || !witness.isForeground() || !atOrigin()) return false;
          // A lock or app switch cancels a pending open. Once published, only
          // route disposal or an actual data deletion retires this snapshot.
          finishOpening();
          route = candidate;
          slots.set(route, value);
          return true;
        });
        if (!pushed) return;
        signal = pushed.signal;
        if (live && !signal.aborted)
          signal.addEventListener('abort', retire, { once: true });
        else retire();
      } catch {
        retire();
      } finally {
        finishOpening();
        if (!signal) retire();
      }
    },
  };
}

type Registration = ReturnType<typeof createOverviewRecentChangesRegistration>;
export const OverviewRecentChangesRegistration =
  createContext<Registration | null>(null);

export type OpenOverviewRecentChanges = (
  value: RecentChangesSnapshot,
  current: () => boolean,
) => void;
export const OverviewRecentChangesOpen =
  createContext<OpenOverviewRecentChanges | null>(null);
