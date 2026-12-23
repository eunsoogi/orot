import { matchesLocalEncounterSelection } from './localEncounterSelection';
import * as remoteReview from './remoteLongEncounterAdmission';
import {
  encounterCanonical,
  validateEncounterApproval,
} from '@orot/agent-runtime';
import type {
  EncounterApproval,
  ExecutionConsentPort,
} from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import { isOnDeviceAppDataProvider } from '../agent/execution/appDataModelAllowlist';
import type { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../storage/secureDatabase';
import { openObservedEncounterPageDatabase } from './observedPageDatabase';
import { persistEncounterApproval } from '../agent/encounter/persistence';
import { readLongTranscriptReview } from '../agent/encounter/longTranscriptReviewRead';
import type { ReviewResult } from './controller';
import { prepareLocalEncounterExtraction } from './localEncounterPageExtraction';
import { watchEncounterOperation } from './encounterOperation';
import { prepareLongEncounterPending } from './prepareLongEncounterPending';
import { beginAppleTranscriptRevision } from './appleTranscriptNative';
import {
  prepareLongEncounterDisplay,
  type LongEncounterOwner as Owner,
} from './settledEncounterDisplay';
export function createLongEncounterReview(
  resolve: typeof resolveSelectedAiProvider,
  nativePlan?: remoteReview.NativeChatGPTEncounterPageOwner,
) {
  const owners = new Map<string, Owner>();
  return {
    async start(
      sourceId: string,
      repository: RecordRepository,
      consent: ExecutionConsentPort,
      signal: AbortSignal,
      start: {
        lifetime: AbortSignal;
        selectionCurrent: (() => boolean) | null;
        progress?: (completed: number) => void;
      },
    ): Promise<ReviewResult> {
      const { lifetime, selectionCurrent, progress } = start;
      if (signal.aborted || lifetime.aborted) return { status: 'cancelled' };
      if (!selectionCurrent?.()) return { status: 'unavailable' };
      // The resolver of a short review reports an unreadable saved choice as a
      // model that cannot be used; a long review gives the same answer.
      const choice = await providerSelectionStore.load().catch(() => undefined);
      if (signal.aborted || lifetime.aborted) return { status: 'cancelled' };
      if (!selectionCurrent()) return { status: 'unavailable' };
      if (choice === undefined) return { status: 'model-unavailable' };
      if (!choice) return { status: 'selection-required' };
      const local = isOnDeviceAppDataProvider(choice.providerId);
      const remote = local
        ? undefined
        : await remoteReview.admitRemoteLongEncounter({
            choice,
            selectionCurrent,
            sourceId,
            lifetime,
            signal,
            resolve,
            consent,
            nativePlan,
          });
      // Reprove the original Start after resolving the current model.
      const selected = local ? await resolve() : null;
      if (signal.aborted || lifetime.aborted) return { status: 'cancelled' };
      if (!selectionCurrent()) return { status: 'unavailable' };
      // The same answer for every selected model that cannot be used, wherever
      // it runs. An unknown selection is not a length problem either.
      if (remote === 'model-unavailable' || selected?.status === 'unavailable')
        return { status: 'model-unavailable' };
      if (selected && selected.status !== 'ready')
        return { status: selected.status };
      const witness = remote ?? selected?.onDeviceSelectionWitness;
      const current = () => selectionCurrent() && witness?.isCurrent() === true;
      if (
        !witness ||
        !current() ||
        (selected && !matchesLocalEncounterSelection(selected, choice))
      )
        return { status: 'unavailable' };
      const prior = owners.get(sourceId);
      prior?.lease.dispose();
      const lease = watchEncounterOperation(lifetime, current);
      if (!lease) return { status: 'unavailable' };
      const operation: Owner = { lease, reviewIsCurrent: remote?.isCurrent };
      owners.set(sourceId, operation);
      const cancel = () => lease.dispose();
      signal.addEventListener('abort', cancel, { once: true });
      let unsubscribeSelection: (() => void) | undefined;
      let published = false;
      lease.signal.addEventListener(
        'abort',
        () => {
          if (owners.get(sourceId)?.lease === lease) owners.delete(sourceId);
          unsubscribeSelection?.();
        },
        { once: true },
      );
      try {
        unsubscribeSelection = witness.subscribe(() => {
          if (!current()) lease.dispose();
        });
        if (lease.signal.aborted) unsubscribeSelection();
        if (!(await lease.confirm()) || signal.aborted)
          return { status: 'unavailable' };
        const database = await openObservedEncounterPageDatabase(
          sourceId,
          lease,
        );
        const executionId = Array.from(
          crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0'),
        ).join('');
        const read = {
          database,
          sourceId,
          signal: lease.signal,
          ownerCurrent: () => !signal.aborted && !lifetime.aborted && current(),
        };
        const appleExecutionId = 'encounter-local-long-' + executionId;
        const revisionLease = local
          ? await beginAppleTranscriptRevision(
              appleExecutionId,
              sourceId,
              lease.signal,
              () =>
                owners.get(sourceId) === operation &&
                !lifetime.aborted &&
                current(),
            )
          : null;
        if (local && !revisionLease) return { status: 'unavailable' };
        if (revisionLease) {
          operation.appleCurrent = revisionLease.confirm;
          operation.appleProtectionCurrent = revisionLease.confirmProtection;
          revisionLease.signal.addEventListener('abort', lease.dispose, {
            once: true,
          });
        }
        const result = remote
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
        if (signal.aborted) return { status: 'cancelled' };
        if (
          result?.status === 'invalid-candidates' &&
          !lease.signal.aborted &&
          read.ownerCurrent()
        )
          return { status: 'invalid-candidates' };
        if (result?.status !== 'complete')
          return {
            status: remote?.denied() ? 'consent-denied' : 'unavailable',
          };
        const pending = await prepareLongEncounterPending({
          sourceId,
          database,
          repository,
          result,
          lease,
          signal,
          current,
        });
        if (!pending || (revisionLease && !revisionLease.confirm()))
          return { status: 'unavailable' };
        const publishedResult = await prepareLongEncounterDisplay({
          database,
          lease,
          lifetime,
          signal,
          current,
          witness,
          revisionLease,
          pending,
        });
        if (!publishedResult) return { status: 'unavailable' };
        operation.pending = pending;
        published = true;
        return publishedResult;
      } finally {
        signal.removeEventListener('abort', cancel);
        if (!published) lease.dispose();
      }
    },
    async decide(
      sourceId: string,
      approval: EncounterApproval,
      signal: AbortSignal,
    ): Promise<ReviewResult | undefined> {
      const owner = owners.get(sourceId);
      const pending = owner?.pending;
      if (!owner || !pending || approval.pending.threadId !== pending.threadId)
        return undefined;
      const decision = JSON.parse(
        JSON.stringify(approval),
      ) as EncounterApproval;
      const stop = () => owner.lease.dispose();
      // Recheck remote and Apple native admission across storage open, and
      // check native ownership/protection inside the SQL write transaction
      // without re-entering the native read fence on the active SQLite handle.
      const live = () =>
        owner.reviewIsCurrent?.() !== false && owner.appleCurrent?.() !== false;
      const liveInTransaction = () =>
        owner.reviewIsCurrent?.() !== false &&
        owner.appleProtectionCurrent?.() !== false;
      signal.addEventListener('abort', stop, { once: true });
      try {
        if (signal.aborted || !(await owner.lease.confirm()) || !live())
          return { status: signal.aborted ? 'cancelled' : 'unavailable' };
        if (
          encounterCanonical(decision.pending) !== encounterCanonical(pending)
        )
          return { status: 'unavailable' };
        validateEncounterApproval(pending, decision);
        if (decision.decision === 'deny') return { status: 'denied' };
        const repository = await openLocalStorage();
        if (!(await owner.lease.confirm()) || !live() || signal.aborted)
          return { status: signal.aborted ? 'cancelled' : 'unavailable' };
        const recordIds = await persistEncounterApproval(
          repository,
          pending,
          decision,
          owner.lease.signal,
          true,
          readLongTranscriptReview,
          liveInTransaction,
        );
        return { status: 'saved', recordIds };
      } catch {
        return { status: signal.aborted ? 'cancelled' : 'unavailable' };
      } finally {
        signal.removeEventListener('abort', stop);
        owner.lease.dispose();
      }
    },
  };
}
