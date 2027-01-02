import type { SqlDatabase } from '@orot/storage';
import {
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
  protectedDatabaseOwnerIdentity,
} from '../../storage/protectedReadEpoch';
import {
  admitScopedEvidenceWitness,
  type OwnedScopedEvidenceWitness,
} from '../../healthEvidence/healthContext/scopedEvidenceWitnessAdmission';
import { proveScopedEvidenceCurrent } from '../../healthEvidence/healthContext/scopedEvidenceProof';
import { scopedPatternStockAdditionalRules } from '../../healthEvidence/healthContext/scopedPatternStockIrrelevantTables';
import type { PatternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import {
  readPatternStockProof,
  type ProtectedPatternOwner,
  type PatternStockRead,
} from './readPatternStockProof';
import type { Selection } from './selectedHealthPatternTypes';

export type { ProtectedPatternOwner } from './readPatternStockProof';

/** Discover dynamic descriptors from a stock protected read, then arm the
 * same native owner before the authoritative repeat. Neither read dispatches
 * a provider. A missing witness retains the prior strict generation fence. */
export async function readProtectedPatternSnapshot<T>(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
  input: Selection,
  read: PatternStockRead<T>,
  selection?: PatternScopedSelection,
) {
  const witnessSlot: { value?: OwnedScopedEvidenceWitness } = {};
  let released = false;
  let preparation: Promise<unknown> | undefined;
  let disposal: Promise<void> | undefined;
  const release = () => {
    if (disposal) return disposal;
    released = true;
    disposal = (async () => {
      try {
        await preparation;
      } finally {
        await witnessSlot.value?.dispose();
      }
    })();
    return disposal;
  };
  const launchCurrent = () =>
    !released &&
    !input.signal.aborted &&
    input.isCurrent() &&
    owner.isCurrent();
  // Register the actual source operation before any protected prepass/arm.
  // Cancellation retires that owner and waits only its own native terminal.
  const ownsScope = !!selection && !!input.registerScopeCleanup;
  if (ownsScope && !input.registerScopeCleanup!(release))
    return { status: 'denied' } as const;
  const prepare = async () => {
    const first = await readPatternStockProof(
      database,
      owner,
      input,
      read,
      selection,
      undefined,
      ownsScope,
    );
    if (first.status !== 'ready') return first;
    let current = first;
    if (first.membership && first.rules && first.identity && ownsScope) {
      const admission = await admitScopedEvidenceWitness({
        database,
        owner: first.identity,
        epoch: first.epoch,
        priorReceipt: first.membership,
        rules: async tx => {
          const extra = await scopedPatternStockAdditionalRules(
            tx,
            first.rules!,
          );
          return extra ? [...first.rules!, ...extra] : undefined;
        },
        signal: input.signal,
        isCurrent: launchCurrent,
        protectedDataAvailable: () => owner.protectedDataAvailable(),
        read: async witness => {
          const repeated = await readPatternStockProof(
            database,
            owner,
            input,
            read,
            selection,
            witness,
          );
          return repeated.status === 'ready' && repeated.membership
            ? {
                receipt: repeated.membership,
                epoch: repeated.epoch,
                value: repeated,
              }
            : undefined;
        },
      });
      if (admission.status === 'ready') {
        witnessSlot.value = admission.witness;
        current = admission.repeat.value;
      } else if (admission.status !== 'strict')
        return {
          status: admission.status === 'unavailable' ? 'failed' : 'denied',
        } as const;
    }
    return { status: 'ready', first, current } as const;
  };
  const pending = prepare();
  preparation = pending;
  const prepared = await pending;
  if (prepared.status !== 'ready') return prepared;
  if (released) return { status: 'denied' } as const;
  const { first, current } = prepared;
  let strictEpoch = first.epoch;
  const sameOwner = () =>
    protectedDatabaseOwnerIdentity(database) === first.identity;
  const sourceCurrent = (signal: AbortSignal) =>
    !signal.aborted && owner.isCurrent() && sameOwner();
  return {
    status: 'ready' as const,
    value: current.value,
    membership: current.membership,
    async reproveSourceOwner(signal: AbortSignal) {
      return (
        sourceCurrent(signal) &&
        (await owner.protectedDataAvailable()) &&
        sourceCurrent(signal)
      );
    },
    async reproveScope(signal: AbortSignal) {
      const witness = witnessSlot.value;
      if (witness && !released && current.membership) {
        let epoch: number | undefined;
        const status = await proveScopedEvidenceCurrent({
          receipt: current.membership,
          signal,
          isCurrent: () => sourceCurrent(signal) && launchCurrent(),
          owner: () => protectedDatabaseOwnerIdentity(database),
          settledEpoch: () => settledRecordMutation(database),
          waitForSettlement: async settlementSignal =>
            (await awaitIndependentReadSettlementResult(
              database,
              undefined,
              settlementSignal,
            )) === 'settled',
          onCurrent: value => {
            epoch = value;
          },
          protectedDataAvailable: () => owner.protectedDataAvailable(),
          read: async freshSignal => {
            const result = await readPatternStockProof(
              database,
              owner,
              { signal: freshSignal, isCurrent: launchCurrent },
              read,
              selection,
              witness,
            );
            return result.status === 'ready' ? result.membership : undefined;
          },
        });
        if (status === 'unavailable')
          throw new Error('Selected Pattern evidence could not be read.');
        if (status !== 'current') return false;
        if (
          epoch === undefined ||
          settledRecordMutation(database) !== epoch ||
          !sourceCurrent(signal)
        )
          return false;
        // After the actual operation ends, no new mutation can be accepted
        // from this retired receipt. The last positively checked epoch is
        // still usable by the old strict source/retention contract.
        strictEpoch = epoch;
        return true;
      }
      const live = () =>
        sourceCurrent(signal) &&
        settledRecordMutation(database) === strictEpoch;
      return live() && (await owner.protectedDataAvailable()) && live();
    },
  };
}
