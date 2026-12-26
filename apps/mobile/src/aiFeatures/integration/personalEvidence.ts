import { registerCanonicalDocumentPromptEvidence } from './canonicalDocumentPromptEvidence';
import { registerCanonicalMedicationPromptEvidence } from './canonicalMedicationSensorPromptEvidence';
import { registerLivePersonalLocation } from './verifiedBoundToolRead';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { ReviewState } from '@orot/domain';
import type { RecordKind } from '@orot/storage';
import { STRUCTURED_RECORD_KINDS, type EvidenceChunk } from '@orot/rag';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { medicalDocumentExamDate } from '../../medicalDocuments/medicalDocumentExamDate';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import {
  indexPersonalRecord,
  personalEvidenceSource,
  personalRecordKey,
  type PersonalEvidenceSources,
  type PersonalRecordShape,
} from './personalEvidenceSource';
import type { StaleEvidenceArtifact } from './localData';
import { healthSourceSemantics } from './healthSourceSemantics';
import { readableMaterialText, rememberMaterialValues } from './materialValues';
import { deviceTimeZone } from '../../i18n/civilTime';

const CHUNKED_KINDS = new Set<RecordKind>([
  ...STRUCTURED_RECORD_KINDS,
  'evidence_span',
  'transcript_segment',
]);

function payload(record: PersonalRecordShape): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([field]) => !['id', 'provenance', 'reviewState'].includes(field),
    ),
  );
}

export function buildPersonalEvidence(
  input: PersonalEvidenceSources & {
    readonly candidateRecords?: readonly LocalHealthEvidenceRecord[];
    readonly persistedChunks: readonly EvidenceChunk[];
    readonly staleArtifacts: readonly StaleEvidenceArtifact[];
    readonly registry: LocalEvidenceReferenceRegistry;
    /** The read is bound to a period, so a document stands in it by its exam date. */
    readonly calendarDates?: boolean;
  },
): {
  readonly items: readonly EvidenceItem[];
  readonly chunks: readonly EvidenceChunk[];
  readonly recordsByEvidenceId: ReadonlyMap<string, LocalHealthEvidenceRecord>;
} {
  const recordsById = new Map<string, LocalHealthEvidenceRecord[]>();
  for (const entry of input.records)
    indexPersonalRecord(recordsById, input.registry, entry);
  const persistedByRecord = new Map(
    input.persistedChunks.map(chunk => [
      personalRecordKey(chunk.metadata.recordType, chunk.metadata.evidenceId),
      chunk,
    ]),
  );
  const staleArtifactKeys = new Set(
    input.staleArtifacts.map(artifact =>
      personalRecordKey(artifact.kind, artifact.id),
    ),
  );
  const timeZone = deviceTimeZone();
  const items: EvidenceItem[] = [];
  const chunks: EvidenceChunk[] = [];
  const recordsByEvidenceId = new Map<string, LocalHealthEvidenceRecord>();
  for (const entry of input.candidateRecords ?? input.records) {
    if (entry.kind === 'source_record') continue;
    const record = entry.record as PersonalRecordShape;
    if (staleArtifactKeys.has(personalRecordKey(entry.kind, record.id)))
      continue;
    const persisted = persistedByRecord.get(
      personalRecordKey(entry.kind, record.id),
    );
    // Persisted chunk generation is the stale-artifact filter for records with RAG support.
    if (CHUNKED_KINDS.has(entry.kind) && !persisted) continue;
    const { source, sourceEntry, sourceGone } = personalEvidenceSource(
      input,
      recordsById,
      entry,
      persisted,
    );
    // It could never pass its own proof, and would refuse the whole result with it.
    if (sourceGone) continue;
    const semantics = healthSourceSemantics(entry);
    // Preserve the payload and revision; share quantity, medication and sleep meanings across AI features.
    const indexText =
      (persisted?.text ?? `${entry.kind}: ${stableJson(payload(record))}`) +
      (semantics ? `\nsourceSemantics: ${stableJson(semantics)}` : '');
    const examDate =
      input.calendarDates &&
      entry.kind === 'evidence_span' &&
      sourceEntry?.kind === 'source_record' &&
      sourceEntry.record.sourceKind === 'medical_document'
        ? medicalDocumentExamDate(entry.record)
        : null;
    // The person picked a day. The start of that day is only how it is stored.
    const reference = examDate
      ? { ...source.reference, effectiveTime: null, effectiveDate: examDate }
      : source.reference;
    const content = readableMaterialText(indexText, timeZone);
    const { item, chunk } = input.registry.addSearchPair(
      { ...source, reference, content, indexText },
      record.reviewState as ReviewState,
      persisted?.metadata.recordType ?? 'evidence_span',
      persisted?.id,
      persisted,
    );
    rememberMaterialValues(item.content, chunk.text);
    if (entry.kind === 'evidence_span' && persisted && sourceEntry)
      registerCanonicalDocumentPromptEvidence(input.registry, item, [
        entry,
        sourceEntry,
      ]);
    if (entry.kind === 'medication_definition' && persisted)
      registerCanonicalMedicationPromptEvidence(input.registry, item, entry);
    registerLivePersonalLocation(input.registry, item);
    items.push(item);
    recordsByEvidenceId.set(item.evidenceId, entry);
    chunks.push(chunk);
  }
  return { items, chunks, recordsByEvidenceId };
}
