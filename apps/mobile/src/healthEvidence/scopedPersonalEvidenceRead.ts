import { scopedPersonalReadReproof } from './scopedPersonalReadReproof';
import type { SqlDatabase } from '@orot/storage';
import type { LocalEvidenceData } from './localEvidenceData';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
} from '../storage/protectedReadEpoch';
import { admitScopedEvidenceWitness } from './healthContext/scopedEvidenceWitnessAdmission';
import type { ScopedHealthRun } from './healthContext/scopedHealthRun';
import {
  personalCandidateReceipt,
  type PersonalCandidateMaterial,
} from './scopedPersonalCandidateReceipt';
import { personalCandidateRules } from './scopedPersonalCandidateRules';
import { trackPersonalJournalRead } from './scopedPersonalJournalRead';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import {
  strictPersonalStamp,
  createStrictPersonalScopeProof,
  type PersonalEvidenceScopeProof,
} from '../aiFeatures/integration/scopedPersonalEvidenceProof';
export type { PersonalEvidenceScopeProof } from '../aiFeatures/integration/scopedPersonalEvidenceProof';

type Readers = Pick<
  LocalEvidenceData,
  | 'readCandidates'
  | 'readManualHistoryCandidates'
  | 'loadCurrentChunks'
  | 'loadStaleArtifacts'
  | 'findIdentifiers'
>;
type MemoryReader = () => Promise<
  readonly import('@orot/agent-memory').PersistedMemoryRecord[]
>;
const owners = new WeakMap<
  LocalEvidenceData['readCandidates'],
  { database: SqlDatabase; readers: Readers; memoryReader?: MemoryReader }
>();

/** Only the actual local-data factory can issue evidence from this native
 * owner. A copied stock RAG adapter retains the same exact read closures. */
export function registerScopedPersonalReadOwner(
  data: LocalEvidenceData,
  database: SqlDatabase,
) {
  owners.set(data.readCandidates, {
    database,
    readers: {
      readCandidates: data.readCandidates,
      readManualHistoryCandidates: data.readManualHistoryCandidates,
      loadCurrentChunks: data.loadCurrentChunks,
      loadStaleArtifacts: data.loadStaleArtifacts,
      findIdentifiers: data.findIdentifiers,
    },
  });
}

/** The actual stock local-data factory adds the existing memory redaction
 * reader to its own registered source closures, not a caller-supplied clone. */
export function bindScopedPersonalMemoryReader(
  data: Readers & { loadMemoryRecords: MemoryReader },
) {
  const issued = owners.get(data.readCandidates);
  if (issued && issued.readers.findIdentifiers === data.findIdentifiers)
    issued.memoryReader = data.loadMemoryRecords;
}

export async function readScopedPersonalEvidence(input: {
  data: Readers & { loadMemoryRecords: MemoryReader };
  run?: ScopedHealthRun;
  query: string;
  scope?: EvidenceCandidateScope;
  signal: AbortSignal;
  isCurrent: () => boolean;
  read(signal: AbortSignal): Promise<PersonalCandidateMaterial>;
}): Promise<{
  material: PersonalCandidateMaterial;
  scopeCurrent?: PersonalEvidenceScopeProof;
  nativeScope?: true;
}> {
  const { data, run, query, scope, signal, read } = input;
  if (!run) return { material: await read(signal) };
  const strictMaterial = async () => {
    run.trackRead(undefined);
    return { material: await read(signal) };
  };
  const issued = owners.get(data.readCandidates);
  const database = issued?.database;
  if (!issued || !database) return strictMaterial();
  const exact = () => {
    const { readers } = issued;
    return (
      owners.get(readers.readCandidates) === issued &&
      data.readCandidates === readers.readCandidates &&
      data.readManualHistoryCandidates ===
        readers.readManualHistoryCandidates &&
      data.loadCurrentChunks === readers.loadCurrentChunks &&
      data.loadStaleArtifacts === readers.loadStaleArtifacts &&
      data.findIdentifiers === readers.findIdentifiers &&
      (scope?.selection === 'health_overview' ||
        data.loadMemoryRecords === issued.memoryReader)
    );
  };
  if (!exact()) return strictMaterial();
  const owned = () => exact() && input.isCurrent() && run.current();
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return strictMaterial();
  if (!owned() || signal.aborted)
    throw new Error('Personal evidence owner retired.');
  if (settledRecordMutation(database) === undefined) {
    const settled = await awaitIndependentReadSettlementResult(
      database,
      undefined,
      signal,
    );
    if (
      settled !== 'settled' ||
      !owned() ||
      signal.aborted ||
      protectedDatabaseOwnerIdentity(database) !== owner
    )
      throw new Error('Personal evidence owner unsettled.');
  }
  const epoch = settledRecordMutation(database);
  if (epoch === undefined)
    throw new Error('Personal evidence owner unsettled.');
  const identity = stableJson([query, scope]);
  const live = () =>
    owned() &&
    stableJson([query, scope]) === identity &&
    protectedDatabaseOwnerIdentity(database) === owner;
  const protection = run.nativeProtection();
  const initial = await strictPersonalStamp(database, owner, epoch).catch(
    () => ({ kind: 'unavailable' }) as const,
  );
  // Only an actual callback without native settlement capability is the old
  // legacy adapter, not a temporarily pending or failed stock owner.
  if (initial.kind === 'legacy') return strictMaterial();
  if (initial.kind !== 'current' || !live())
    throw new Error('Personal evidence owner unavailable.');
  const strict = () =>
    createStrictPersonalScopeProof({
      database,
      owner,
      epoch,
      live,
      protection,
      stamp: initial.stamp,
    });
  const available = () => !!protection && !protection.signal.aborted;
  const prepass = await read(signal);
  if (signal.aborted || !live())
    throw new Error('Personal evidence owner retired.');
  if (
    !protection ||
    !available() ||
    settledRecordMutation(database) !== epoch ||
    scope?.selection === 'saved_recording_transcript'
  ) {
    run.trackRead(undefined);
    return { material: prepass, scopeCurrent: strict() };
  }
  const prior = personalCandidateReceipt(owner, epoch, query, scope, prepass);
  if (!prior) {
    run.trackRead(undefined);
    return { material: prepass, scopeCurrent: strict() };
  }
  const result = await admitScopedEvidenceWitness({
    database,
    owner,
    epoch,
    priorReceipt: prior,
    rules: tx => personalCandidateRules(tx, query, scope, prepass),
    signal,
    isCurrent: () => live() && available(),
    protectedDataAvailable: protection.available,
    async read(witness) {
      const value = await read(signal);
      const receipt = personalCandidateReceipt(
        owner,
        epoch,
        query,
        scope,
        value,
        witness,
      );
      return receipt ? { receipt, epoch, value } : undefined;
    },
  });
  if (result.status === 'strict' && live()) {
    run.trackRead(undefined);
    return { material: prepass, scopeCurrent: strict() };
  }
  if (result.status !== 'ready')
    throw new Error('Personal evidence scope unavailable.');
  if (!run.own(() => result.witness.dispose())) {
    await result.witness.dispose();
    throw new Error('Personal evidence scope retired.');
  }
  if (!live()) throw new Error('Personal evidence scope retired.');
  const scopeCurrent = scopedPersonalReadReproof({
    database,
    owner,
    query,
    scope,
    receipt: result.repeat.receipt,
    witness: result.witness,
    live,
    available,
    protection,
    read,
  });
  trackPersonalJournalRead({
    run,
    owner,
    live,
    available,
    protection,
    witness: result.witness,
    epoch: result.repeat.epoch,
  });
  return { material: result.repeat.value, scopeCurrent, nativeScope: true };
}
