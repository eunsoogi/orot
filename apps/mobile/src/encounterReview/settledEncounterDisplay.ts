import { subscribeTranscriptCorrection } from '../storage/transcriptCorrectionVisibility';
import type { EncounterPending } from '@orot/agent-runtime';
import type { watchEncounterNativeAdmission } from './nativeAdmission';
import type { SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';

/** The display lease can outlive Apple inference and approval receipts.
 * It has no API for reading transcript text or approving a result. */
export async function settleEncounterDisplay(input: {
  database: SqlDatabase;
  sourceId: string;
  pending: AbortSignal;
  lifetime: AbortSignal;
  current: () => boolean;
  subscribe: (changed: () => void) => () => void;
}) {
  const { database, sourceId, pending, lifetime, current, subscribe } = input;
  const revision = captureIndependentReadRevision(database);
  if (!revision || pending.aborted || lifetime.aborted) return;
  const owner = new AbortController();
  const retire = () => owner.abort();
  const owns = () =>
    !owner.signal.aborted &&
    !lifetime.aborted &&
    current() &&
    revision.current();
  if (!owns()) return;
  const stopRevision = revision.watch(retire);
  const stopCorrection = subscribeTranscriptCorrection(
    database,
    sourceId,
    retire,
  );
  const stopSelection = subscribe(() => {
    if (!owns()) retire();
  });
  const cleanup = () => {
    lifetime.removeEventListener('abort', retire);
    stopRevision?.();
    stopCorrection();
    stopSelection();
  };
  if (owner.signal.aborted) {
    cleanup();
    return;
  }
  owner.signal.addEventListener('abort', cleanup, { once: true });
  lifetime.addEventListener('abort', retire, { once: true });
  if (!stopRevision || !owns() || pending.aborted) retire();
  if (!owner.signal.aborted)
    return { signal: owner.signal, current: owns, retire };
}

export async function prepareLongEncounterDisplay(input: {
  database: SqlDatabase;
  lease: NonNullable<ReturnType<typeof watchEncounterNativeAdmission>>;
  lifetime: AbortSignal;
  signal: AbortSignal;
  current: () => boolean;
  witness: { subscribe: (changed: () => void) => () => void };
  revisionLease: { confirm: () => boolean } | null;
  pending: EncounterPending;
}) {
  const {
    database,
    lease,
    lifetime,
    signal,
    current,
    witness,
    revisionLease,
    pending,
  } = input;
  const display = revisionLease
    ? await settleEncounterDisplay({
        database,
        sourceId: pending.sourceId,
        pending: lease.signal,
        lifetime,
        current,
        subscribe: changed => witness.subscribe(changed),
      })
    : undefined;
  if (
    lease.signal.aborted ||
    signal.aborted ||
    (revisionLease && !revisionLease.confirm())
  ) {
    display?.retire();
    return;
  }
  return {
    status: 'pending' as const,
    pending,
    retireSignal: lease.signal,
    ...(display ? { display } : {}),
    ...(revisionLease ? { canPresent: revisionLease.confirm } : {}),
  };
}

export type LongEncounterOwner = {
  pending?: EncounterPending;
  readonly lease: NonNullable<ReturnType<typeof watchEncounterNativeAdmission>>;
  readonly reviewIsCurrent?: () => boolean;
  appleCurrent?: () => boolean;
};
