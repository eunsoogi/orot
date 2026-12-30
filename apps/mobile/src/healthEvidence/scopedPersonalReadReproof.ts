import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
} from '../storage/protectedReadEpoch';
import { scopedMutationControlVersion } from '../storage/scopedMutationControl';
import {
  proveScopedEvidenceCurrent,
  type ScopedEvidenceReceipt,
} from './healthContext/scopedEvidenceProof';
import type { OwnedScopedEvidenceWitness } from './healthContext/scopedEvidenceWitnessAdmission';
import type { PersonalEvidenceScopeProof } from '../aiFeatures/integration/scopedPersonalEvidenceProof';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import {
  personalCandidateReceipt,
  type PersonalCandidateMaterial,
} from './scopedPersonalCandidateReceipt';
/** Reprove the same original personal selector; never mint a new scope. */
export function scopedPersonalReadReproof(input: {
  database: SqlDatabase;
  owner: object;
  query: string;
  scope?: EvidenceCandidateScope;
  receipt: ScopedEvidenceReceipt;
  witness: OwnedScopedEvidenceWitness;
  live(): boolean;
  available(): boolean;
  protection: { available(): Promise<boolean> };
  read(signal: AbortSignal): Promise<PersonalCandidateMaterial>;
}): PersonalEvidenceScopeProof {
  const {
    database,
    owner,
    query,
    scope,
    receipt,
    witness,
    live,
    available,
    protection,
    read,
  } = input;
  return async checkSignal => {
    let confirmedEpoch: number | undefined;
    let confirmedControl: number | undefined;
    const status = await proveScopedEvidenceCurrent({
      receipt: receipt,
      signal: checkSignal,
      isCurrent: () => live() && available(),
      owner: () => protectedDatabaseOwnerIdentity(database),
      settledEpoch: () => settledRecordMutation(database),
      waitForSettlement: async settlementSignal =>
        (await awaitIndependentReadSettlementResult(
          database,
          undefined,
          settlementSignal,
        )) === 'settled',
      onCurrent: value => {
        confirmedEpoch = value;
        confirmedControl = scopedMutationControlVersion(owner);
      },
      protectedDataAvailable: protection.available,
      async read(reproofSignal) {
        const currentEpoch = settledRecordMutation(database);
        if (currentEpoch === undefined) return;
        const value = await read(reproofSignal);
        return settledRecordMutation(database) === currentEpoch
          ? personalCandidateReceipt(
              owner,
              currentEpoch,
              query,
              scope,
              value,
              witness,
            )
          : undefined;
      },
    });
    const current = () =>
      confirmedEpoch !== undefined &&
      confirmedControl !== undefined &&
      settledRecordMutation(database) === confirmedEpoch &&
      scopedMutationControlVersion(owner) === confirmedControl &&
      live() &&
      available() &&
      !checkSignal.aborted;
    return status === 'current' && current() ? { current } : undefined;
  };
}
