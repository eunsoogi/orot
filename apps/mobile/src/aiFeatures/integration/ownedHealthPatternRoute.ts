import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { subscribeHealthPatternPresentationLoss } from './healthPatternPresentationLoss';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { runOwnedHealthPattern } from './ownedHealthPatternRun';
import type {
  ComparableHealthPattern,
  HealthPatternRouteCapability,
} from '../../routes/overview/healthPatternScreenTypes';
import { createSelectedHealthPatternService } from './selectedHealthPatternService';
import type { PatternResult } from './selectedHealthPatternTypes';

const cancelled = { status: 'cancelled' } as const;
const changed = { status: 'changed' } as const;
const unavailable = { status: 'unavailable' } as const;

/** Borrow only the already-admitted stock owner. A step, plan or UI flag never opens a database. */
export function createOwnedHealthPatternRoute(
  dependencies: Parameters<typeof createSelectedHealthPatternService>[0],
): HealthPatternRouteCapability {
  return {
    async acquire(scope) {
      if (scope.signal.aborted || !scope.isCurrent()) return;
      const native = createNativeProtectedDataWitness();
      let confirmProtection = bindLocalProtectedDataGeneration();
      const database = currentCanonicalEvidenceOwner();
      if (!database || !native?.isForeground() || !confirmProtection) return;
      let retired = false;
      let stopProtection: (() => void) | undefined;
      let stopOwnerLoss: (() => void) | undefined;
      let foreground: ReturnType<typeof subscribeToAppStateChanges> | undefined;
      const ownsPresentation = () =>
        !retired &&
        !scope.signal.aborted &&
        scope.isCurrent() &&
        currentCanonicalEvidenceOwner() === database;
      let foregroundActive = native.isForeground();
      let locked = false;
      let epoch = 0;
      const authorization = new Set<() => void>();
      const publish = () => [...authorization].forEach(listener => listener());
      const current = () =>
        ownsPresentation() &&
        foregroundActive &&
        native.isForeground() &&
        !locked;
      const dispose = () => {
        if (retired) return;
        retired = true;
        stopProtection?.();
        stopOwnerLoss?.();
        foreground?.remove();
        scope.signal.removeEventListener('abort', dispose);
        authorization.clear();
      };
      const retire = () => {
        dispose();
        scope.retire();
      };
      // The protection generation belongs to work, not the visible result.
      // Never resample on return. A new gesture obtains its own proof.
      const confirm = async () => {
        const ticket = epoch;
        const valid = () => current() && ticket === epoch;
        if (!valid()) return false;
        confirmProtection ??= bindLocalProtectedDataGeneration();
        const allowed = await confirmProtection?.(valid);
        if (!valid()) return false;
        // A missed lock can surface first as a different generation during
        // a protected operation. Cancel that operation, keeping its display.
        if (!allowed) park();
        return allowed === true;
      };
      const park = () => {
        epoch++;
        confirmProtection = null;
        publish();
      };
      try {
        scope.signal.addEventListener('abort', dispose, { once: true });
        stopProtection = native.subscribeToLoss(
          () => {
            locked = true;
            park();
          },
          () => {
            locked = false;
            publish();
          },
        );
        stopOwnerLoss = subscribeHealthPatternPresentationLoss(retire);
        if (!(await confirm())) {
          dispose();
          return;
        }
      } catch {
        dispose();
        return;
      }
      foreground = subscribeToAppStateChanges(phase => {
        const nextActive = phase === 'active';
        if (nextActive === foregroundActive) return;
        foregroundActive = nextActive;
        if (!nextActive) park();
        else publish();
      });
      const service = createSelectedHealthPatternService({
        ...dependencies,
        requireOnDeviceSelectionWitness: true,
      });
      const results = new WeakMap<ComparableHealthPattern, PatternResult>();
      return {
        isCurrent: current,
        ownsPresentation,
        subscribeAuthorization(listener) {
          authorization.add(listener);
          return () => authorization.delete(listener);
        },
        signal: scope.signal,
        confirm,
        dispose,
        launch(selected, window, operation) {
          // Pressing or sending needs the screen. What it started does not.
          if (!(operation.composerOrigin ? ownsPresentation() : current()))
            return Promise.resolve(cancelled);
          return runOwnedHealthPattern({
            native,
            database,
            service,
            store: scope.store,
            shownOwner: { isCurrent: current, protectedDataAvailable: confirm },
            question: selected,
            window,
            operation,
            keep: (shown, result) => results.set(shown, result),
          });
        },
        async readSource(shown, reference, isCurrent, signal) {
          const original = results.get(shown);
          const admittedEpoch = epoch;
          const active = () =>
            epoch === admittedEpoch &&
            !signal.aborted &&
            current() &&
            isCurrent();
          if (!original) return changed;
          if (!active() || !(await confirm()) || !active()) return unavailable;
          const source = await service.openSource(original, reference, {
            signal,
            isCurrent: active,
          });
          // Losing access says nothing about the records. Report a change
          // only while access still holds, so the sheet can offer a retry.
          const settled = source.status !== 'changed' || (await confirm());
          return settled && active() ? source : unavailable;
        },
      };
    },
  };
}
