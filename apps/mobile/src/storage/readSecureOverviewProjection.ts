import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import type { ObserveOverviewProtectionRefusal } from './overviewKeychainReadiness';
import {
  bindOverviewReadContinuity,
  type OverviewProjectionPublication,
} from './overviewReadContinuity';
import type { DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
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
  const unavailable = () =>
    input.protectedChart
      ? protectedOverviewUnavailable()
      : ('unavailable' as const);
  let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
  const admission = new AbortController();
  const abort = () => admission.abort();
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  // The chart reads the real store once. App-side protection approval, loss
  // subscriptions and publish-time re-proofs are not part of this path.
  const sameOwner = () => !admission.signal.aborted && input.ownerIsCurrent();
  let epochRetired = false;
  let recovering = false;
  let scope: OverviewReborrowScope | undefined;
  const eligible = () =>
    Boolean(scope && !scope.signal.aborted && scope.current()) && sameOwner();
  const current = () => {
    if (!sameOwner() || (recovering && !eligible())) return false;
    if (epoch && !epoch.current()) {
      epochRetired = true;
      return false;
    }
    return true;
  };
  const confirm = async () => true;
  const readOnce = async (): Promise<OverviewReadOutcome> => {
    if (!current() || !epoch) return 'discarded';
    const physicalReader = epoch.beginPhysicalReader();
    if (!physicalReader) return 'discarded';
    const publication = bindOverviewReadContinuity(input, confirm);
    const snapshot = (traceAttempt?: number) =>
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
        value => publication.publish(value, traceAttempt),
        physicalReader,
      );
    return input.protectedChart
      ? observeColdOverview('ordinary', 'read', snapshot, result =>
          result === 'published' ? 'completed' : result,
        )
      : snapshot();
  };
  try {
    if (!current()) return 'discarded';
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
    if (outcome === 'discarded' && epochRetired && sameOwner())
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
  }
}
