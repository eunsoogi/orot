import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

const PERMISSION_DISMISSAL_WAIT_MS = 5_000;

/** HealthKit can report completion before its sheet dismisses. Only a live
 * explicit press owns this short continuation; background or route/protection
 * loss retires it permanently, even if the same screen returns. */
export function createSettingsPermissionContinuation({
  ownership,
  canContinue,
  dismissalWaitMs = PERMISSION_DISMISSAL_WAIT_MS,
}: {
  readonly ownership?: NavigationRouteOwnership;
  readonly canContinue: () => boolean;
  /** `null` waits as long as the screen lives, for work that already holds photos. */
  readonly dismissalWaitMs?: number | null;
}) {
  let retired = false;
  let backgroundInterrupted = false;
  let disposed = false;
  let end!: () => void;
  const aborted = new Promise<void>(resolve => {
    end = resolve;
  });
  const protection = createNativeProtectedDataWitness();
  const routeCurrent = () => ownership?.isCurrent() !== false;
  let waiting:
    | { readonly promise: Promise<boolean>; resolve(value: boolean): void }
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (isReady: boolean) => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    const current = waiting;
    waiting = undefined;
    current?.resolve(isReady);
  };
  const retire = (background = false) => {
    backgroundInterrupted = background && (!retired || backgroundInterrupted);
    retired = true;
    finish(false);
    end();
  };
  const phase = subscribeToAppStateChanges(state => {
    if (!routeCurrent() || (state !== 'active' && state !== 'inactive'))
      retire(state === 'background' && routeCurrent());
    else if (state === 'active' && waiting) finish(!retired && canContinue());
  });
  const owner = ownership?.subscribe(() => {
    if (!routeCurrent()) retire();
  });
  const lost = protection?.subscribeToLoss(() => retire());
  const cleared = subscribeLocalDataClear(() => retire());

  async function active() {
    if (retired || !routeCurrent()) return false;
    return (
      canContinue() &&
      (!protection || (await protection.confirmAvailable())) &&
      !retired &&
      routeCurrent() &&
      canContinue()
    );
  }

  async function ready() {
    if (retired || !routeCurrent()) return false;
    if (AppState.currentState === 'active') return active();
    if (AppState.currentState !== 'inactive') {
      retire();
      return false;
    }
    if (!waiting) {
      let resolve!: (value: boolean) => void;
      const promise = new Promise<boolean>(finishWait => {
        resolve = finishWait;
      });
      waiting = { promise, resolve };
      if (dismissalWaitMs !== null) timer = setTimeout(retire, dismissalWaitMs);
    }
    return (await waiting.promise) && active();
  }

  return {
    ready,
    isCurrent: () =>
      !retired &&
      routeCurrent() &&
      AppState.currentState === 'active' &&
      canContinue(),
    canReportInterruption: () =>
      backgroundInterrupted && !disposed && routeCurrent() && canContinue(),
    aborted,
    dispose() {
      if (disposed) return;
      disposed = true;
      retire();
      phase.remove();
      owner?.();
      lost?.();
      cleared();
    },
  };
}
