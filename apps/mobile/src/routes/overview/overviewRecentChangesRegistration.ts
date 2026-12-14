import { createContext } from 'react';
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
) {
  const slots = new WeakMap<Route, RecentChangesSnapshot>();
  const listeners = new Set<() => void>();
  let opening = false;
  let retireCurrent: (() => void) | undefined;
  return {
    get: (route: Route) => slots.get(route),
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
      opening = true;
      let route: Route | undefined;
      let live = true;
      let signal: AbortSignal | undefined;
      const stop: Array<() => void> = [];
      const retire = () => {
        if (!live) return;
        live = false;
        if (retireCurrent === retire) retireCurrent = undefined;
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
        const releaseProtection = witness.subscribeToLoss(retire);
        if (!live) releaseProtection();
        else stop.push(releaseProtection);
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
        opening = false;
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
