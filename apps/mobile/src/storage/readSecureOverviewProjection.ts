import {
  markColdOverview,
  observeColdOverview,
} from '../appEntry/coldOverviewTrace';
import type { ObserveOverviewProtectionRefusal } from './overviewKeychainReadiness';
import {
  bindOverviewReadContinuity,
  type OverviewProjectionPublication,
} from './overviewReadContinuity';
import type { DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
} from './protectedReadEpoch';
import {
  readIndependentOverviewSnapshot,
  type OverviewReadOutcome,
} from '../routes/overview/independentOverviewSnapshot';

export function protectedOverviewUnavailable(): never {
  // Compatibility fallback must never open a denied protected chart.
  throw new Error('Protected Overview read unavailable.');
}
export type OverviewReborrowScope = Readonly<{
  signal: AbortSignal;
  current: () => boolean;
  release?: () => void;
}>;
export type OpenOverviewReborrow = () => OverviewReborrowScope | undefined;
/** The key-capable secure opener calls this narrow chart reader only after
 * existing writer initialization. No source/agent repository is exposed. */
export async function readSecureOverviewProjection<T>(input: {
  owner: DB;
  ownerIsCurrent: () => boolean;
  open: Parameters<typeof readIndependentOverviewSnapshot>[0];
  project: (tx: SqlExecutor) => Promise<T>;
  signal: AbortSignal;
  publish: OverviewProjectionPublication<T>;
  protectedChart: boolean;
  onInitialProtectionDenied?: ObserveOverviewProtectionRefusal | undefined;
  reborrow?: OpenOverviewReborrow | undefined;
}): Promise<OverviewReadOutcome> {
  const protection = createNativeProtectedDataWitness();
  const unavailable = () =>
    input.protectedChart
      ? protectedOverviewUnavailable()
      : ('unavailable' as const);
  if (!protection) return unavailable();
  let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
  const admission = new AbortController();
  const abort = () => admission.abort();
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  let unsubscribe: (() => void) | undefined;
  const sameOwner = () =>
    !admission.signal.aborted &&
    protection.isForeground() &&
    input.ownerIsCurrent();
  let epochRetired = false;
  let proofRefused = false;
  let recovering = false;
  let scope: OverviewReborrowScope | undefined;
  const eligible = () =>
    Boolean(scope && !scope.signal.aborted && scope.current()) &&
    sameOwner() &&
    !proofRefused;
  const current = () => {
    if (!sameOwner() || (recovering && !eligible())) return false;
    if (epoch && !epoch.current()) {
      epochRetired = true;
      return false;
    }
    return true;
  };
  const confirm = async () => {
    const confirmed = await protection.confirmAvailable();
    if (!confirmed) proofRefused = true;
    return confirmed;
  };
  const readOnce = async (): Promise<OverviewReadOutcome> => {
    if (!current() || !epoch) return 'discarded';
    const physicalReader = epoch.beginPhysicalReader();
    if (!physicalReader) return 'discarded';
    const publication = bindOverviewReadContinuity(input, confirm);
    const snapshot = () =>
      readIndependentOverviewSnapshot(
        input.open,
        current,
        publication.confirm,
        input.protectedChart
          ? tx =>
              observeColdOverview('ordinary', 'projection', () =>
                input.project(tx),
              )
          : input.project,
        input.protectedChart
          ? value => {
              markColdOverview('ordinary', 'publication', 'completed');
              publication.publish(value);
            }
          : publication.publish,
        physicalReader,
      );
    return input.protectedChart
      ? observeColdOverview('ordinary', 'read', snapshot, result =>
          result === 'published' ? 'completed' : result,
        )
      : snapshot();
  };
  try {
    unsubscribe = protection.subscribeToLoss(abort);
    if (!current()) return 'discarded';
    const availability = await (input.protectedChart
      ? observeColdOverview(
          'ordinary',
          'protection',
          protection.readAvailability,
          value => (value === true ? 'completed' : 'unavailable'),
        )
      : protection.readAvailability());
    if (!current()) return 'discarded';
    if (availability === false)
      input.onInitialProtectionDenied?.(input.ownerIsCurrent);
    if (availability !== true) return 'discarded';
    epoch = acquireIndependentReadEpoch(input.owner);
    if (!epoch) {
      if (!input.protectedChart) return unavailable();
      // Startup writers can outlast the chart transition. This mounted read
      // waits for the same writer receipt until its foreground lease ends; a
      // detached or unconfirmed writer remains a terminal refusal.
      const settlement = await observeColdOverview(
        'ordinary',
        'writer',
        () =>
          awaitIndependentReadSettlementResult(
            input.owner,
            undefined,
            admission.signal,
          ),
        value => (value === 'settled' ? 'completed' : 'unavailable'),
      );
      if (!current()) return 'discarded';
      if (settlement !== 'settled') return protectedOverviewUnavailable();
      // Check after settlement on the same owner, before the independently keyed
      // reader can open. Any next writer invalidates the newly borrowed epoch.
      epoch = acquireIndependentReadEpoch(input.owner);
      if (!epoch || !(await confirm()) || !current()) return 'discarded';
    }
    let outcome = await readOnce();
    if (outcome === 'discarded' && epochRetired && sameOwner() && !proofRefused)
      scope = input.reborrow?.();
    if (scope && eligible()) {
      // The first read has already settled its physical close. A retired
      // epoch cannot authorize old rows, even if its writer later settles.
      epoch?.dispose();
      epoch = undefined;
      const waiting = new AbortController();
      const cancelWait = () => waiting.abort();
      const stops = [admission.signal, scope.signal];
      for (const stop of stops) {
        stop.addEventListener('abort', cancelWait, { once: true });
        if (stop.aborted) cancelWait();
      }
      try {
        const settlement = await observeColdOverview(
          'ordinary',
          'writer',
          () =>
            awaitIndependentReadSettlementResult(
              input.owner,
              undefined,
              waiting.signal,
            ),
          value => (value === 'settled' ? 'completed' : 'unavailable'),
        );
        if (
          settlement === 'settled' &&
          eligible() &&
          (await confirm()) &&
          eligible()
        ) {
          epoch = acquireIndependentReadEpoch(input.owner);
          recovering = true;
          if (epoch) outcome = await readOnce();
        }
      } finally {
        for (const stop of stops) stop.removeEventListener('abort', cancelWait);
      }
    }
    return outcome === 'unavailable' ? unavailable() : outcome;
  } finally {
    input.signal.removeEventListener('abort', abort);
    epoch?.dispose();
    scope?.release?.();
    unsubscribe?.();
  }
}
