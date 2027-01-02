import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import type { admitRemoteLongEncounter } from './remoteLongEncounterAdmission';
import { openObservedEncounterPageDatabase } from './observedPageDatabase';
import { prepareLocalEncounterExtraction } from './localEncounterPageExtraction';
import { prepareLongEncounterPending } from './prepareLongEncounterPending';
import { beginAppleTranscriptRevision } from './appleTranscriptNative';
import {
  prepareLongEncounterDisplay,
  type LongEncounterOwner,
} from './settledEncounterDisplay';
import {
  watchEncounterOperation,
  type EncounterOperation,
} from './encounterOperation';
import { stoppedLongReview } from './startAdmission';
import { EncounterTranscriptChangedError } from '../agent/encounter/longTranscriptReviewRead';
import { bindLocalProtectedDataGeneration } from './localEncounterProtection';
import {
  isCorrectedLongEncounter,
  readLongEncounterRevision,
} from './longEncounterRevision';
import type { ReviewResult } from './controller';

type Remote = Exclude<
  Awaited<ReturnType<typeof admitRemoteLongEncounter>>,
  string | null | undefined
>;

/** Keep one admitted owner across fresh page attempts. Only the canonical
 * committed correction lineage can replace a retired attempt. */
export async function runLongEncounterAttempts(input: {
  sourceId: string;
  repository: RecordRepository;
  consent: ExecutionConsentPort;
  signal: AbortSignal;
  lifetime: AbortSignal;
  current: () => boolean;
  owns: () => boolean;
  operation: LongEncounterOwner;
  witness: { subscribe: (changed: () => void) => () => void };
  remote?: Remote;
  selected?: Extract<SelectedAiResolution, { status: 'ready' }>;
  local: boolean;
  progress?: (completed: number) => void;
}): Promise<ReviewResult> {
  const {
    sourceId,
    repository,
    consent,
    signal,
    lifetime,
    current,
    owns,
    operation,
    witness,
    remote,
    selected,
    local,
    progress,
  } = input;
  const parent = operation.lease;
  const live = () =>
    !signal.aborted &&
    !lifetime.aborted &&
    !parent.signal.aborted &&
    owns() &&
    current();
  let attempt: EncounterOperation | undefined;
  let published = false;
  const database = await openObservedEncounterPageDatabase(
    sourceId,
    parent,
    () => {
      if (published) parent.dispose();
      else attempt?.dispose();
    },
  );
  // A new Apple receipt must not revive the protected-data generation that
  // admitted the original review, even if a lock/unlock event was missed.
  const protection = local ? bindLocalProtectedDataGeneration() : undefined;
  const protectedNow = () =>
    local ? protection?.(live) : Promise.resolve(true);
  const snapshot = () =>
    readLongEncounterRevision(database, repository, sourceId, parent.signal);
  if (!live() || !(await protectedNow()))
    return { status: stoppedLongReview(remote?.denied()) };
  let baseline = await snapshot();
  while (baseline && live() && !remote?.denied()) {
    if (!(await protectedNow()) || !live()) break;
    attempt = watchEncounterOperation(parent.signal, live);
    if (!attempt) break;
    const lease = attempt;
    lease.signal.addEventListener(
      'abort',
      () => {
        if (published) parent.dispose();
      },
      { once: true },
    );
    let resultStatus: string | undefined;
    try {
      const executionId = Array.from(
        crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0'),
      ).join('');
      const read = {
        database,
        sourceId,
        signal: lease.signal,
        ownerCurrent: live,
      };
      const appleExecutionId = 'encounter-local-long-' + executionId;
      const revisionLease = local
        ? await beginAppleTranscriptRevision(
            appleExecutionId,
            sourceId,
            lease.signal,
            live,
          )
        : null;
      if (revisionLease) {
        if (!(await protectedNow())) {
          revisionLease.dispose();
          break;
        }
        // A failed revision check may be the committed correction itself.
        // Keep the original protection witness, but let canonical metadata
        // decide whether that retired revision warrants a fresh attempt.
        if (!revisionLease.confirm()) lease.dispose();
        operation.appleCurrent = revisionLease.confirm;
        operation.appleProtectionCurrent = revisionLease.confirmProtection;
        revisionLease.signal.addEventListener('abort', lease.dispose, {
          once: true,
        });
      }
      const extracted = remote
        ? await remote.extract(
            read,
            'encounter-remote-long-' + executionId,
            progress,
          )
        : selected &&
          revisionLease &&
          (await prepareLocalEncounterExtraction({
            read,
            selected,
            consent,
            progress,
            executionId: appleExecutionId,
            revisionLease,
          }));
      if (extracted && extracted.status === 'complete') {
        const pending = await prepareLongEncounterPending({
          sourceId,
          database,
          repository,
          result: extracted,
          lease,
          signal,
          current: live,
        });
        if (pending && (!revisionLease || revisionLease.confirm())) {
          const displayed = await prepareLongEncounterDisplay({
            database,
            lease,
            lifetime,
            signal,
            current,
            witness,
            revisionLease,
            pending,
          });
          if (displayed) {
            operation.pending = pending;
            published = true;
            return displayed;
          }
        }
      } else if (extracted && !lease.signal.aborted && live())
        resultStatus = extracted.status;
    } catch (error) {
      if (!live() || remote?.denied()) break;
      // A retired source or exact revision mismatch can reach this boundary.
      // Unrelated model/storage errors under a live attempt are not retried.
      if (
        !lease.signal.aborted &&
        !(error instanceof EncounterTranscriptChangedError)
      )
        throw error;
    } finally {
      if (!published) lease.dispose();
    }
    if (
      signal.aborted ||
      !live() ||
      remote?.denied() ||
      !(await protectedNow())
    )
      break;
    const latest = await snapshot().catch(() => undefined);
    if (!latest || !isCorrectedLongEncounter(baseline, latest))
      return { status: stoppedLongReview(remote?.denied(), resultStatus) };
    baseline = latest;
    progress?.(0);
  }
  return {
    status: signal.aborted ? 'cancelled' : stoppedLongReview(remote?.denied()),
  };
}
