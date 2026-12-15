import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import type { ObserveOverviewProtectionRefusal } from './overviewKeychainReadiness';
import {
  bindOverviewReadContinuity,
  type OverviewProjectionPublication,
} from './overviewReadContinuity';
import type { DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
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
  retryInitialContention?: boolean;
  onInitialProtectionDenied?: ObserveOverviewProtectionRefusal | undefined;
  /** Kept for existing callers; a snapshot read never needs a reborrow. */
  reborrow?: OpenOverviewReborrow | undefined;
}): Promise<OverviewReadOutcome> {
  const unavailable = () =>
    input.protectedChart
      ? protectedOverviewUnavailable()
      : ('unavailable' as const);
  const admission = new AbortController();
  const abort = () => admission.abort();
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  // The reader opens its own read-only connection and reads inside one read
  // transaction: one committed snapshot. Writers on the shared connection,
  // such as Conversation tool events, neither refuse, delay nor discard it.
  // Only owner changes, cancellation or scoped initial lock contention discard
  // a read. Other open or SQL failures remain unavailable. Real writes reach
  // the screen through committed-change invalidators, not a display-time recheck.
  const current = () => !admission.signal.aborted && input.ownerIsCurrent();
  try {
    if (!current()) return 'discarded';
    const publication = bindOverviewReadContinuity(input, async () => true);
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
        undefined,
        input.retryInitialContention,
      );
    const outcome = await (input.protectedChart
      ? observeColdOverview('ordinary', 'read', snapshot, result =>
          result === 'published' ? 'completed' : result,
        )
      : snapshot());
    return outcome === 'unavailable' ? unavailable() : outcome;
  } finally {
    input.signal.removeEventListener('abort', abort);
  }
}
