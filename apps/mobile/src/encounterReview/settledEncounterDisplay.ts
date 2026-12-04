import { AppState } from 'react-native';
import type { EncounterPending } from '@orot/agent-runtime';
import type { watchEncounterNativeAdmission } from './nativeAdmission';
import type { SqlDatabase } from '@orot/storage';
import { hasAppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { watchSavedReportNativeProtection } from '../generatedReports/savedReportNativeProtection';
import { isCurrentLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import { readVisitProtectionGeneration } from './localEncounterProtection';

/** The display lease can outlive Apple inference and approval receipts.
 * It has no API for reading transcript text or approving a result. */
export async function settleEncounterDisplay(input: {
  database: SqlDatabase;
  pending: AbortSignal;
  lifetime: AbortSignal;
  current: () => boolean;
  subscribe: (changed: () => void) => () => void;
}) {
  const { database, pending, lifetime, current, subscribe } = input;
  if (!hasAppointmentPreparationSnapshotSurface) return;
  const revision = captureIndependentReadRevision(database);
  const generation = await readVisitProtectionGeneration();
  if (!generation || !revision || pending.aborted || lifetime.aborted) return;
  const owner = new AbortController();
  const retire = () => owner.abort();
  const owns = () =>
    !owner.signal.aborted &&
    !lifetime.aborted &&
    current() &&
    isCurrentLocalAgentMemoryDatabase(database) &&
    revision.current();
  if (!owns()) return;
  const witness = watchSavedReportNativeProtection(
    owner.signal,
    retire,
    undefined,
    owns,
  );
  if (!witness) return;
  const stopRevision = revision.watch(retire);
  const stopSelection = subscribe(() => {
    if (!owns()) retire();
  });
  let foreground = 0;
  const phase = AppState.addEventListener('change', state => {
    const request = ++foreground;
    if (state !== 'active') return;
    if (!owns()) return retire();
    readVisitProtectionGeneration().then(next => {
      if (
        request === foreground &&
        !owner.signal.aborted &&
        next &&
        next !== generation
      )
        retire();
    });
  });
  const cleanup = () => {
    lifetime.removeEventListener('abort', retire);
    stopRevision?.();
    stopSelection();
    phase.remove();
  };
  if (owner.signal.aborted) {
    cleanup();
    return;
  }
  owner.signal.addEventListener('abort', cleanup, { once: true });
  lifetime.addEventListener('abort', retire, { once: true });
  if (!stopRevision || !owns() || pending.aborted || !witness.current())
    retire();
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
