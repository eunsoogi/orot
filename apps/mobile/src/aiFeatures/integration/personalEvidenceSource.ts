import type { EvidenceReference } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import type {
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import { currentPersonalEvidenceRecord } from './currentPersonalEvidenceRecord';
import { guardDoseMedicationSource } from './doseSourceGuard';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';
import type { ReadValidationChunks } from './evidenceValidationContext';
import type { StaleEvidenceArtifact } from './localData';
import { personalChunkReproof } from './personalChunkReproof';
import { createPersonalSourceReaders } from './personalSourceReader';

export interface PersonalRecordShape {
  readonly id: string;
  readonly effectiveAt?: unknown;
  readonly provenance?: {
    readonly origin?: string;
    readonly sourceRecordIds?: readonly string[];
    readonly source?: { readonly system?: string };
  };
  readonly reviewState?: { readonly status?: string };
  readonly unit?: unknown;
}

export function personalRecordKey(kind: string, id: string): string {
  return `${kind}\u0000${id}`;
}

function evidenceReviewState(
  record: PersonalRecordShape,
): EvidenceReference['reviewState'] {
  if (record.reviewState?.status === 'reviewed') return 'reviewed';
  return record.reviewState ? 'unreviewed' : 'unknown';
}

type RecordsById = ReadonlyMap<string, readonly LocalHealthEvidenceRecord[]>;

/** Everything a record's own proof needs, whichever route cites the record. */
export interface PersonalEvidenceSources {
  readonly records: readonly LocalHealthEvidenceRecord[];
  readonly loadCurrentPersistedChunks: () => Promise<readonly EvidenceChunk[]>;
  readonly loadCurrentPersistedChunksFor?: ReadValidationChunks;
  readonly loadCurrentStaleArtifacts: () => Promise<
    readonly StaleEvidenceArtifact[]
  >;
  readonly repository: LocalHealthEvidenceRepository;
}

/** Index one record and hide its identifiers before any record is cited. */
export function indexPersonalRecord(
  recordsById: Map<string, LocalHealthEvidenceRecord[]>,
  registry: LocalEvidenceReferenceRegistry,
  entry: LocalHealthEvidenceRecord,
) {
  // Provenance IDs can name transcript segments or other records, so retain each ID's kind.
  const matches = recordsById.get(entry.record.id);
  if (matches) matches.push(entry);
  else recordsById.set(entry.record.id, [entry]);
  registry.registerSensitiveIdentifier(entry.record.id);
  for (const sourceId of entry.record.provenance.sourceRecordIds)
    registry.registerSensitiveIdentifier(sourceId);
}

/** The exact reference of one record with the readers and the validator that
 * prove it again. It holds no text for a model or a search index. */
export function personalEvidenceSource(
  input: PersonalEvidenceSources,
  recordsById: RecordsById,
  entry: LocalHealthEvidenceRecord,
  persisted: EvidenceChunk | undefined,
) {
  const record = entry.record as PersonalRecordShape;
  const linkedIds = record.provenance?.sourceRecordIds ?? [];
  const sourceId = persisted?.metadata.sourceId ?? linkedIds[0] ?? record.id;
  const sourceCandidates = recordsById.get(sourceId) ?? [];
  const sourceEntry =
    sourceCandidates.find(candidate => candidate.kind === 'source_record') ??
    (sourceCandidates.length === 1 ? sourceCandidates[0] : undefined);
  // Recheck the citation's selected source even when it is not in the row's provenance list.
  const sourceIdsToValidate = [...new Set([...linkedIds, sourceId])];
  const recordFingerprint = fingerprint(entry.record);
  const reference: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId,
    sourceRevision: fingerprint(sourceEntry?.record ?? { id: sourceId }),
    evidenceId: record.id,
    evidenceRevision: recordFingerprint,
    locator: persisted?.metadata.evidenceLocator ?? {
      kind: 'local_record',
      recordKind: entry.kind,
      recordId: record.id,
      sourceRecordIds: [...linkedIds],
    },
    effectiveTime:
      typeof record.effectiveAt === 'string' ? record.effectiveAt : null,
    ...(typeof record.unit === 'string' ? { unit: record.unit } : {}),
    reviewState: evidenceReviewState(record),
  };
  const personalSource = createPersonalSourceReaders({
    record: entry,
    recordFingerprint,
    sourceIds: sourceIdsToValidate,
    recordsById,
    repository: input.repository,
    externalHealthKitIds: record.provenance?.source?.system === 'healthkit',
  });
  const doseSource = guardDoseMedicationSource(
    entry,
    input.records,
    input.repository,
    personalSource.readSource,
    input.loadCurrentStaleArtifacts,
  );
  return {
    sourceEntry,
    source: {
      reference,
      readSource: doseSource.readSource,
      openSaved: personalSource.openSaved,
      validate: personalChunkReproof(
        input,
        entry,
        persisted,
        async (signal, currentChunk, context) => {
          if (signal.aborted) return false;
          if (!(await doseSource.validate(signal))) return false;
          const current = await currentPersonalEvidenceRecord(
            input,
            entry,
            signal,
            context,
          );
          if (!current || fingerprint(current) !== recordFingerprint)
            return false;
          if (persisted && !(await currentChunk())) return false;
          for (const sourceRecordId of sourceIdsToValidate) {
            const candidates = recordsById.get(sourceRecordId) ?? [];
            // IDs are only locally unique per table; exclude only this exact kind-and-ID pair.
            const dependencies = candidates.filter(
              candidate =>
                candidate.kind !== entry.kind ||
                candidate.record.id !== record.id,
            );
            if (dependencies.length === 0) {
              const isSelfReference = candidates.some(
                candidate =>
                  candidate.kind === entry.kind &&
                  candidate.record.id === record.id,
              );
              if (isSelfReference) continue;
            }
            // HealthKit sample and concept IDs are external identities, not SQLCipher row IDs.
            if (
              dependencies.length === 0 &&
              candidates.length === 0 &&
              record.provenance?.source?.system === 'healthkit'
            ) {
              continue;
            }
            if (dependencies.length !== 1) return false;
            const expected = dependencies[0];
            if (!expected) return false;
            const currentSource = await input.repository.readRecord(
              expected.kind,
              sourceRecordId,
              signal,
            );
            if (
              !currentSource ||
              fingerprint(currentSource) !== fingerprint(expected.record)
            ) {
              return false;
            }
          }
          if (record.provenance?.origin === 'derived') {
            const currentStaleKeys = await context.once(
              input.loadCurrentStaleArtifacts,
              async () =>
                new Set(
                  (await input.loadCurrentStaleArtifacts()).map(artifact =>
                    personalRecordKey(artifact.kind, artifact.id),
                  ),
                ),
            );
            if (currentStaleKeys.has(personalRecordKey(entry.kind, record.id)))
              return false;
          }
          return !signal.aborted;
        },
      ),
    },
  };
}
