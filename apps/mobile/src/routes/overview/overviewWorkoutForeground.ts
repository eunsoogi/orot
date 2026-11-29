import type { WorkoutReadCause } from '../../healthkit/workoutReadDiagnostics';
import { confirmOverviewWorkoutProtection } from './overviewWorkoutProtection';
import type { WorkoutChoiceReceipt } from './earlyWorkoutChoice';
import type { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import type { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

type Protection = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type Event = Parameters<Parameters<Protection['subscribe']>[0]>[0];
export type WorkoutForegroundOwner = {
  foreground?: (active: boolean) => void;
  settled?: boolean;
  interrupted?: boolean;
  reconfirming?: boolean;
  recovering?: boolean;
  usable?: () => boolean;
  waitForOwner?: () => Promise<boolean> | undefined;
  recover?: () => Promise<void>;
};

export type OverviewWorkoutReadOwner = WorkoutForegroundOwner & {
  abort: AbortController;
  epoch?: ReturnType<typeof acquireIndependentReadEpoch>;
  stopExpiry?: () => void;
  staleStartup?: boolean;
  receipt?: WorkoutChoiceReceipt;
};

/** Release all waiters and protected witnesses when the mounted owner retires. */
export function retireOverviewWorkoutReadOwner(
  owner?: OverviewWorkoutReadOwner,
) {
  owner?.foreground?.(false);
  owner?.stopExpiry?.();
  owner?.abort.abort();
  owner?.epoch?.dispose();
}

export function createOverviewWorkoutForeground<
  T extends WorkoutForegroundOwner,
>(input: {
  phase: () => string;
  owner: () => T | undefined;
  current: (target: T) => boolean;
  confirm: (target: T) => Promise<boolean>;
  retire: (showUnavailable?: boolean) => void;
  start: (cause: WorkoutReadCause) => void;
  pause: () => void;
  restored: () => void;
  pending: () => void;
}) {
  const {
    phase,
    owner,
    current,
    confirm,
    retire,
    start,
    pause,
    restored,
    pending,
  } = input;
  let inactiveSince: number | undefined;
  function foreground(cause: WorkoutReadCause = 'appForegroundUnowned') {
    if (phase() !== 'active') return;
    const wasInactive = inactiveSince !== undefined;
    const pausedFor =
      inactiveSince === undefined ? 0 : Date.now() - inactiveSince;
    inactiveSince = undefined;
    const existing = owner();
    const temporarilyBlocked = existing?.waitForOwner?.();
    if (
      existing &&
      ((!existing.settled && pausedFor > 5_000) ||
        (!temporarilyBlocked &&
          !existing.recovering &&
          existing.usable?.() === false))
    ) {
      // A retired snapshot is not an empty or denied result. The parent
      // selection may still be revalidating before its successor can start.
      const sourceInvalid = existing.settled;
      retire(false);
      pending();
      cause = sourceInvalid ? 'sourceOwnerInvalid' : 'interruptedRetry';
    }
    const target = owner();
    if (!target) {
      start(cause);
      return;
    }
    const ready = target.foreground;
    target.foreground = undefined;
    ready?.(true);
    if (target.settled && wasInactive && !target.reconfirming) {
      target.reconfirming = true;
      confirm(target)
        .then(async valid => {
          if (valid && temporarilyBlocked) {
            const resumed = await temporarilyBlocked;
            if (resumed && !(await confirm(target))) valid = false;
          }
          if (phase() !== 'active') return;
          if (valid && current(target) && !target.usable?.()) {
            pending();
            await target.recover?.();
          }
          if (current(target) && (!valid || !target.usable?.())) retire();
        })
        .catch(() => {
          if (phase() === 'active' && current(target)) retire();
        })
        .finally(() => {
          target.reconfirming = false;
        });
    }
  }
  return (event: Event) => {
    if (event.kind === 'protectedData' && !event.available) retire();
    else if (event.kind === 'protectedData') {
      restored();
      foreground('protectedRestored');
    } else if (event.kind === 'foreground') foreground();
    else if (event.kind === 'phase') {
      if (phase() === 'inactive') {
        pause();
        inactiveSince ??= Date.now();
        const active = owner();
        if (active && !active.settled) active.interrupted = true;
      } else if (phase() === 'active') foreground();
      else if (phase() === 'background') {
        pause();
        inactiveSince ??= Date.now();
        // Only unfinished work is cancelled. The accepted result still has
        // independent access-loss and source witnesses.
        if (!owner()?.settled) {
          retire(false);
          pending();
        }
      } else retire();
    }
  };
}

export function confirmProtection<T extends WorkoutForegroundOwner>(
  current: (owner: T) => boolean,
  phase: () => string,
  probe: ReturnType<
    typeof import('../../healthkit/workoutProtectionProbe').createWorkoutProtectionProbe
  >,
  protection: Protection,
) {
  return confirmOverviewWorkoutProtection(current, phase, target =>
    probe.confirm(() => current(target), protection.protectedDataAvailable),
  );
}
