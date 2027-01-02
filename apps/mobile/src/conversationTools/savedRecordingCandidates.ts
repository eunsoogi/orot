import { retainedRecords } from '../aiFeatures/integration/retainedMaterial';
import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import {
  fingerprint,
  jsonByteLength,
  MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
} from '../aiFeatures/integration/evidenceUtils';
import type { SavedRecording } from '../healthEvidence/savedRecordingCatalog';

/** Closed gap tokens the model reads; no record content or error text. */
export const savedRecordingGaps = Object.freeze({
  /** Several recordings matched, so none was read. */
  choice: 'saved_recording_choice_required',
  /** More recordings matched than this result lists. */
  more: 'saved_recording_more_candidates_ask_for_title_or_date',
  /** No saved recording matches, or it was deleted. */
  missing: 'saved_recording_not_found',
  /** The recording is saved, but its transcript cannot be read. */
  untranscribed: 'saved_recording_transcript_unavailable',
});

const candidateLimit = 8;

const requestedRange = ({ allowedScope }: EvidenceSearchRequest) =>
  allowedScope.timeRange ? { requestedTimeRange: allowedScope.timeRange } : {};

export function unavailableRecording(
  request: EvidenceSearchRequest,
  gap: string,
): EvidenceBatch {
  return {
    items: [],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [],
        ...requestedRange(request),
        gaps: [gap],
        truncated: false,
        resultLimit: request.resultLimit,
        returnedCount: 0,
        unavailable: true,
      },
    ],
    conflicts: [],
  };
}

/** Only what the picker shows for a recording: title, time and length. */
export async function recordingCandidates(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  request: EvidenceSearchRequest,
  rows: readonly SavedRecording[],
): Promise<EvidenceBatch> {
  const batch = (items: readonly EvidenceItem[]): EvidenceBatch => ({
    items,
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
        ...requestedRange(request),
        gaps: [
          savedRecordingGaps.choice,
          ...(items.length < rows.length ? [savedRecordingGaps.more] : []),
        ],
        truncated: items.length < rows.length,
        resultLimit: request.resultLimit,
        returnedCount: items.length,
      },
    ],
    conflicts: [],
  });
  const limit = Math.min(
    request.maxPayloadBytes,
    MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
  );
  let listed = batch([]);
  for (const row of rows.slice(
    0,
    Math.min(candidateLimit, request.resultLimit),
  )) {
    const item = await candidate(data, registry, row, request.signal);
    if (!item) continue;
    const next = batch([...listed.items, item]);
    if (jsonByteLength(next) > limit) break;
    listed = next;
  }
  return listed.items.length
    ? listed
    : unavailableRecording(request, savedRecordingGaps.missing);
}

async function candidate(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  row: SavedRecording,
  signal: AbortSignal,
): Promise<EvidenceItem | undefined> {
  const read = (current: AbortSignal) =>
    data.repository.readRecord('source_record', row.id, current);
  const record = await read(signal);
  // Deleted since the list was read: it is no longer a choice.
  if (!record) return undefined;
  const revision = fingerprint(record);
  return registry.add({
    retained: retainedRecords([{ kind: 'source_record', record }]),
    reference: {
      sourceKind: 'personal_record',
      sourceId: row.id,
      sourceRevision: revision,
      evidenceId: row.id,
      evidenceRevision: revision,
      locator: {
        kind: 'local_record',
        recordKind: 'source_record',
        recordId: row.id,
        sourceRecordIds: [],
      },
      effectiveTime: row.createdAt,
      reviewState: 'unknown',
    },
    content: JSON.stringify({
      type: 'saved_recording_candidate',
      title: row.title ?? null,
      recordedAt: row.localRecordedAt,
      ...(row.recordingDurationMs === undefined
        ? {}
        : { durationSeconds: Math.round(row.recordingDurationMs / 1000) }),
    }),
    async validate(current) {
      const latest = await read(current);
      return !current.aborted && !!latest && fingerprint(latest) === revision;
    },
    async readSource(current) {
      const latest = await read(current);
      if (current.aborted) return { status: 'unavailable' };
      if (!latest) return { status: 'missing' };
      if (fingerprint(latest) !== revision) return { status: 'changed' };
      return {
        status: 'available',
        document: {
          sourceKind: 'personal_record',
          records: [{ kind: 'source_record', record: latest }],
        },
      };
    },
  });
}
