// Incremental chunk cache bound to a reader instance via WeakMap for DB-rotation isolation.
import type { SourceRecord, TranscriptEvidenceSegment } from '@orot/domain';
import { decodeStoredRecord } from '@orot/storage';
import type { PersistedEvidenceSnapshotReader, RecordKind } from '@orot/storage';
import {
  chunkEvidenceSpan,
  chunkStructuredRecord,
  chunkTranscriptSegment,
  STRUCTURED_RECORD_KINDS,
} from './chunking';
import type { EvidenceChunk, EvidenceSpanDocumentContext, StructuredRecordKind } from './chunking';
import type { PersistedEvidenceReader } from './persistedRecords';

interface CachedSourceEntry {
  readonly payloadJson: string;
  readonly record: SourceRecord;
}

interface CachedSpanEntry {
  readonly payloadJson: string;
  readonly sourceRecordId: string;
  readonly documentKey: string;
  readonly chunk: EvidenceChunk;
}

interface CachedTranscriptEntry {
  readonly payloadJson: string;
  readonly segment: TranscriptEvidenceSegment;
  readonly chunk: EvidenceChunk;
}

interface CachedStructuredEntry {
  readonly payloadJson: string;
  readonly chunk: EvidenceChunk;
}

interface IncrementalEvidenceCache {
  readonly revision: string;
  readonly chunks: readonly EvidenceChunk[];
  readonly sources: ReadonlyMap<string, CachedSourceEntry>;
  readonly spans: ReadonlyMap<string, CachedSpanEntry>;
  readonly transcripts: ReadonlyMap<string, CachedTranscriptEntry>;
  readonly structured: ReadonlyMap<string, CachedStructuredEntry>;
}

export interface PersistedChunkHelpers {
  compareText(left: string, right: string): number;
  recordKey(kind: RecordKind, id: string): string;
  documentContextForSource(source: SourceRecord): EvidenceSpanDocumentContext | undefined;
  latestTranscriptRevisions(
    segments: readonly TranscriptEvidenceSegment[],
  ): TranscriptEvidenceSegment[];
  readStaleArtifactKeys(
    reader: PersistedEvidenceReader,
    transcriptIds: readonly string[],
  ): Promise<Set<string>>;
  compareChunks(left: EvidenceChunk, right: EvidenceChunk): number;
}

const incrementalCaches = new WeakMap<PersistedEvidenceReader, IncrementalEvidenceCache>();

/** Drops any incremental chunk cache bound to this reader instance. */
export function invalidatePersistedEvidenceChunkCache(reader: PersistedEvidenceReader): void {
  incrementalCaches.delete(reader);
}

function documentContextKey(source: SourceRecord): string {
  return source.sourceKind === 'medical_document'
    ? JSON.stringify([source.ingestedAt, source.title ?? null])
    : '';
}

/**
 * Reuses decoded records and built EvidenceChunks across unchanged raw
 * payload_json rows while immediately reflecting edits, new transcript
 * revisions, stale-artifact invalidations, deletions, wipes, and DB rotations.
 */
export async function buildIncrementalSnapshotChunks(
  reader: PersistedEvidenceReader,
  snapshot: PersistedEvidenceSnapshotReader,
  helpers: PersistedChunkHelpers,
): Promise<EvidenceChunk[]> {
  const revision = await snapshot.readRevision();
  const previous = incrementalCaches.get(reader);
  if (previous && previous.revision === revision) {
    return [...previous.chunks];
  }

  const sourceRows = await snapshot.listRawRecords('source_record');
  const nextSources = new Map<string, CachedSourceEntry>();
  const sourcesById = new Map<string, SourceRecord>();
  const sourceIds: string[] = [];
  const audioSourceIds: string[] = [];

  for (const row of sourceRows) {
    const cached = previous?.sources.get(row.id);
    const record =
      cached && cached.payloadJson === row.payloadJson
        ? cached.record
        : decodeStoredRecord('source_record', row.payloadJson);
    nextSources.set(row.id, { payloadJson: row.payloadJson, record });
    sourcesById.set(record.id, record);
    sourceIds.push(record.id);
    if (record.sourceKind === 'audio_recording') audioSourceIds.push(record.id);
  }

  const [spanRows, segmentRows, structuredRaw] = await Promise.all([
    snapshot.listRawEvidenceSpansForSources(sourceIds),
    snapshot.listRawTranscriptsForRecordings(audioSourceIds),
    Promise.all(
      STRUCTURED_RECORD_KINDS.map(async (kind) => ({
        kind,
        rows: await snapshot.listRawRecords(kind),
      })),
    ),
  ]);

  const nextTranscripts = new Map<string, CachedTranscriptEntry>();
  const allSegments: TranscriptEvidenceSegment[] = [];
  for (const row of segmentRows) {
    const cached = previous?.transcripts.get(row.id);
    if (cached && cached.payloadJson === row.payloadJson) {
      nextTranscripts.set(row.id, cached);
      allSegments.push(cached.segment);
    } else {
      const segment = decodeStoredRecord('transcript_segment', row.payloadJson);
      nextTranscripts.set(row.id, {
        payloadJson: row.payloadJson,
        segment,
        chunk: chunkTranscriptSegment(segment),
      });
      allSegments.push(segment);
    }
  }

  const transcriptIds = [...new Set(allSegments.map((segment) => segment.transcriptId))].sort(
    helpers.compareText,
  );
  const staleKeys = await helpers.readStaleArtifactKeys(reader, transcriptIds);

  const chunks: EvidenceChunk[] = [];
  for (const segment of helpers.latestTranscriptRevisions(allSegments)) {
    const entry = nextTranscripts.get(segment.id);
    chunks.push(entry ? entry.chunk : chunkTranscriptSegment(segment));
  }

  const nextSpans = new Map<string, CachedSpanEntry>();
  for (const row of spanRows) {
    if (staleKeys.has(helpers.recordKey('evidence_span', row.id))) continue;
    const cached = previous?.spans.get(row.id);
    if (cached && cached.payloadJson === row.payloadJson) {
      const source = sourcesById.get(cached.sourceRecordId);
      if (source && cached.documentKey === documentContextKey(source)) {
        nextSpans.set(row.id, cached);
        chunks.push(cached.chunk);
        continue;
      }
    }
    const span = decodeStoredRecord('evidence_span', row.payloadJson);
    const source = sourcesById.get(span.sourceRecordId);
    if (!source) continue;
    const chunk = chunkEvidenceSpan(span, helpers.documentContextForSource(source));
    nextSpans.set(row.id, {
      payloadJson: row.payloadJson,
      sourceRecordId: span.sourceRecordId,
      documentKey: documentContextKey(source),
      chunk,
    });
    chunks.push(chunk);
  }

  const nextStructured = new Map<string, CachedStructuredEntry>();
  for (const { kind, rows } of structuredRaw) {
    for (const row of rows) {
      const key = helpers.recordKey(kind, row.id);
      if (staleKeys.has(key)) continue;
      const cached = previous?.structured.get(key);
      if (cached && cached.payloadJson === row.payloadJson) {
        nextStructured.set(key, cached);
        chunks.push(cached.chunk);
        continue;
      }
      const record = decodeStoredRecord(kind, row.payloadJson);
      const chunk = chunkStructuredRecord(kind as StructuredRecordKind, record);
      nextStructured.set(key, { payloadJson: row.payloadJson, chunk });
      chunks.push(chunk);
    }
  }

  chunks.sort(helpers.compareChunks);
  incrementalCaches.set(reader, {
    revision,
    chunks,
    sources: nextSources,
    spans: nextSpans,
    transcripts: nextTranscripts,
    structured: nextStructured,
  });
  return [...chunks];
}
