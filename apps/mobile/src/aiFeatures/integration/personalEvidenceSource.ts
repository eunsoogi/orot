import type { EvidenceReference } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import type {
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import {
  citesNamedSources,
  type UnloadedSources,
} from '../../healthEvidence/unloadedSources';
import { guardDoseMedicationSource } from './doseSourceGuard';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';
import type { StaleEvidenceArtifact } from './localData';
import { chunkUnchanged, type CurrentChunkReaders } from './chunkUnchanged';
import { createPersonalSourceReaders } from './personalSourceReader';
import { retainedRecords } from './retainedMaterial';
import { linkedDoseMedication } from '../../healthEvidence/doseMedicationLink';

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
export interface PersonalEvidenceSources extends CurrentChunkReaders {
  readonly records: readonly LocalHealthEvidenceRecord[];
  readonly loadCurrentStaleArtifacts: () => Promise<
    readonly StaleEvidenceArtifact[]
  >;
  readonly repository: LocalHealthEvidenceRepository;
  /** Without it, a source that has no row here refuses its record. */
  readonly unloadedSources?: UnloadedSources;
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

/** The record with its loaded sources and the medication a dose names. */
function citedRecords(
  { records }: PersonalEvidenceSources,
  recordsById: RecordsById,
  entry: LocalHealthEvidenceRecord,
  sourceIds: readonly string[],
) {
  const cited = new Map(
    [
      entry,
      ...sourceIds.flatMap(id => recordsById.get(id) ?? []),
      linkedDoseMedication(entry, records),
    ].flatMap(item =>
      item ? [[personalRecordKey(item.kind, item.record.id), item]] : [],
    ),
  );
  return [...cited.values()];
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
  // HealthKit sample and concept IDs are external identities, not SQLCipher row IDs.
  const ownSample = record.provenance?.source?.system === 'healthkit';
  const unloadedSources = citesNamedSources(entry)
    ? input.unloadedSources
    : undefined;
  const isUnloaded = (id: string) => !ownSample && !recordsById.has(id);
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
    externalHealthKitIds: ownSample,
    unloadedSources,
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
    /** The read already knew that a source is deleted, replaced or kept from AI. */
    sourceGone:
      input.unloadedSources !== undefined &&
      sourceIdsToValidate.some(
        id => isUnloaded(id) && !unloadedSources?.present.has(id),
      ),
    source: {
      reference,
      readSource: doseSource.readSource,
      openSaved: personalSource.openSaved,
      retained: retainedRecords(
        citedRecords(input, recordsById, entry, sourceIdsToValidate),
      ),
      validate: async (signal: AbortSignal) => {
        let present: ReadonlySet<string> | undefined;
        if (signal.aborted) return false;
        if (!(await doseSource.validate(signal))) return false;
        const current = await input.repository.readRecord(
          entry.kind,
          record.id,
          signal,
        );
        if (!current || fingerprint(current) !== recordFingerprint)
          return false;
        if (
          persisted &&
          !(await chunkUnchanged(input, entry, persisted, signal))
        )
          return false;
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
          if (
            dependencies.length === 0 &&
            candidates.length === 0 &&
            ownSample
          ) {
            continue;
          }
          if (unloadedSources && isUnloaded(sourceRecordId)) {
            present ??= await unloadedSources.readPresent();
            if (!present.has(sourceRecordId)) return false;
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
          const stale = await input.loadCurrentStaleArtifacts();
          if (
            stale.some(
              ({ kind, id }) => kind === entry.kind && id === record.id,
            )
          )
            return false;
        }
        return !signal.aborted;
      },
    },
  };
}
