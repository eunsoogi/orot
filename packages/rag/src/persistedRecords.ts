// Read persisted evidence through repository APIs and honor transcript invalidation without mutating source records.
import type { EvidenceSpan, SourceRecord, TranscriptEvidenceSegment } from '@orot/domain';
import type { PersistedEvidenceSnapshotReader, RecordKind, RecordRepository } from '@orot/storage';
import {
  chunkEvidenceSpan,
  chunkStructuredRecord,
  chunkTranscriptSegment,
  STRUCTURED_RECORD_KINDS,
} from './chunking';
import type { EvidenceChunk, EvidenceSpanDocumentContext, StructuredRecordKind } from './chunking';
import {
  buildIncrementalSnapshotChunks,
  invalidatePersistedEvidenceChunkCache,
} from './persistedEvidenceIncremental';

export { invalidatePersistedEvidenceChunkCache };

export type PersistedEvidenceReader = Pick<RecordRepository, 'list'> & {
  evidenceSpans: Pick<RecordRepository['evidenceSpans'], 'listForSourceRecord'> &
    Partial<Pick<RecordRepository['evidenceSpans'], 'listForSourceRecords'>>;
  transcripts: Pick<RecordRepository['transcripts'], 'listForRecording' | 'listStaleArtifacts'> &
    Partial<
      Pick<
        RecordRepository['transcripts'],
        'listForRecordings' | 'listStaleArtifactsForTranscripts'
      >
    >;
  readonly evidenceSnapshot?: PersistedEvidenceSnapshotReader;
};

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function recordKey(kind: RecordKind, id: string): string {
  return kind + '\u0000' + id;
}

function documentContextForSource(source: SourceRecord): EvidenceSpanDocumentContext | undefined {
  return source.sourceKind === 'medical_document'
    ? { ingestedAt: source.ingestedAt, ...(source.title ? { title: source.title } : {}) }
    : undefined;
}

function latestTranscriptRevisions(
  segments: readonly TranscriptEvidenceSegment[],
): TranscriptEvidenceSegment[] {
  const latest = new Map<string, TranscriptEvidenceSegment>();
  for (const segment of segments) {
    const current = latest.get(segment.transcriptId);
    if (!current || segment.revision > current.revision) {
      latest.set(segment.transcriptId, segment);
    } else if (segment.revision === current.revision && segment.id !== current.id) {
      throw new Error('A transcript segment has conflicting records for the same revision.');
    }
  }
  return [...latest.values()].sort(
    (left, right) =>
      compareText(left.recordingSourceId, right.recordingSourceId) ||
      left.audioRange.startMs - right.audioRange.startMs ||
      left.segmentOrdinal - right.segmentOrdinal ||
      compareText(left.transcriptId, right.transcriptId),
  );
}

async function readStaleArtifactKeys(
  reader: PersistedEvidenceReader,
  transcriptIds: readonly string[],
): Promise<Set<string>> {
  if (transcriptIds.length === 0) return new Set();
  const artifacts = reader.transcripts.listStaleArtifactsForTranscripts
    ? await reader.transcripts.listStaleArtifactsForTranscripts(transcriptIds)
    : (
        await Promise.all(
          transcriptIds.map((transcriptId) => reader.transcripts.listStaleArtifacts(transcriptId)),
        )
      ).flat();
  return new Set(artifacts.map((artifact) => recordKey(artifact.kind, artifact.id)));
}

function compareChunks(left: EvidenceChunk, right: EvidenceChunk): number {
  return (
    compareText(left.metadata.recordType, right.metadata.recordType) ||
    compareText(left.metadata.sourceId, right.metadata.sourceId) ||
    compareText(left.metadata.evidenceId, right.metadata.evidenceId)
  );
}

const incrementalHelpers = {
  compareText,
  recordKey,
  documentContextForSource,
  latestTranscriptRevisions,
  readStaleArtifactKeys,
  compareChunks,
};

async function readAllSourceEvidence(
  reader: PersistedEvidenceReader,
  sourceRecords: readonly SourceRecord[],
): Promise<{ spans: EvidenceSpan[]; segments: TranscriptEvidenceSegment[] }> {
  const sourceIds = sourceRecords.map((source) => source.id);
  const audioSourceIds = sourceRecords
    .filter((source) => source.sourceKind === 'audio_recording')
    .map((source) => source.id);
  const [spans, segments] = await Promise.all([
    reader.evidenceSpans.listForSourceRecords
      ? reader.evidenceSpans.listForSourceRecords(sourceIds)
      : Promise.all(sourceIds.map((id) => reader.evidenceSpans.listForSourceRecord(id))).then(
          (groups) => groups.flat(),
        ),
    reader.transcripts.listForRecordings
      ? reader.transcripts.listForRecordings(audioSourceIds)
      : Promise.all(audioSourceIds.map((id) => reader.transcripts.listForRecording(id))).then(
          (groups) => groups.flat(),
        ),
  ]);
  return { spans, segments };
}

export async function buildPersistedEvidenceChunks(
  reader: PersistedEvidenceReader,
): Promise<EvidenceChunk[]> {
  if (reader.evidenceSnapshot) {
    return buildIncrementalSnapshotChunks(reader, reader.evidenceSnapshot, incrementalHelpers);
  }

  const sourceRecords = await reader.list('source_record');
  const sourcesById = new Map(sourceRecords.map((source) => [source.id, source]));
  const { spans, segments: allSegments } = await readAllSourceEvidence(reader, sourceRecords);
  const transcriptIds = [...new Set(allSegments.map((segment) => segment.transcriptId))].sort(
    compareText,
  );
  const [staleKeys, structuredRecords] = await Promise.all([
    readStaleArtifactKeys(reader, transcriptIds),
    Promise.all(
      STRUCTURED_RECORD_KINDS.map(async (kind) => ({
        kind,
        records: await reader.list(kind),
      })),
    ),
  ]);

  const chunks: EvidenceChunk[] = [];
  for (const segment of latestTranscriptRevisions(allSegments)) {
    chunks.push(chunkTranscriptSegment(segment));
  }
  for (const span of spans) {
    if (staleKeys.has(recordKey('evidence_span', span.id))) continue;
    const source = sourcesById.get(span.sourceRecordId);
    if (!source) continue;
    // Imported documents carry their title and exam-date state with every excerpt.
    chunks.push(chunkEvidenceSpan(span, documentContextForSource(source)));
  }
  for (const { kind, records } of structuredRecords) {
    for (const record of records) {
      if (staleKeys.has(recordKey(kind, record.id))) continue;
      chunks.push(chunkStructuredRecord(kind as StructuredRecordKind, record));
    }
  }
  return chunks.sort(compareChunks);
}
