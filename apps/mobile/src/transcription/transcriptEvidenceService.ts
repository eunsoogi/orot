import type { RecordRepository, StaleTranscriptArtifact } from '@orot/storage';
import type { SourceRecord, TranscriptEvidenceSegment } from '@orot/domain';
import type { RecordingPlaybackRange } from '../recording/recordingTypes';
import { recordingService } from '../recording/recordingService';
import { appleOnDeviceSpeechTranscriptionProvider } from './index';
import type { AppleOnDeviceSpeechProvider } from './provider';
import { TranscriptRecognitionError } from './TranscriptRecognitionError';
import { transcriptAudioRange } from './transcriptAudioRange';
import { completeProductionRecap } from './productionRecapCompletion';
import { publishRecapUpdate } from './recapUpdates';
import { bindTranscriptReadOwner } from './transcriptReadOwner';

type RepositoryLoader = () => Promise<RecordRepository>;
type TranscriptionProvider = Pick<
  AppleOnDeviceSpeechProvider,
  'transcribeRecording'
>;
export interface TranscriptRecordingView {
  readonly source: SourceRecord;
  readonly ownerCurrent?: () => boolean;
  readonly segments: readonly TranscriptEvidenceSegment[];
  readonly staleArtifacts: readonly StaleTranscriptArtifact[];
}

export interface TranscriptEvidenceService {
  load(recordingSourceId?: string): Promise<TranscriptRecordingView | null>;
  transcribe(
    recordingSourceId: string,
    signal?: AbortSignal,
  ): Promise<TranscriptEvidenceSegment[]>;
  correct(segmentId: string, text: string): Promise<TranscriptEvidenceSegment>;
  play(segment: TranscriptEvidenceSegment): Promise<RecordingPlaybackRange>;
}

async function loadLocalRepository(): Promise<RecordRepository> {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return openLocalStorage();
}

export function createTranscriptEvidenceService(
  options: {
    loadRepository?: RepositoryLoader;
    provider?: TranscriptionProvider;
    playRange?: typeof recordingService.playRange;
    now?: () => Date;
    /** Recap composition is injected by the visit-association owner; speech never guesses a visit or approves content. */
    onTranscribed?: (
      sourceId: string,
      segments: readonly TranscriptEvidenceSegment[],
      signal: AbortSignal,
    ) => Promise<unknown>;
  } = {},
): TranscriptEvidenceService {
  const loadRepository = options.loadRepository ?? loadLocalRepository;
  const provider = options.provider ?? appleOnDeviceSpeechTranscriptionProvider;
  const playRange = options.playRange ?? recordingService.playRange;
  const now = options.now ?? (() => new Date());
  const activeTranscriptions = new Map<
    string,
    Promise<TranscriptEvidenceSegment[]>
  >();

  async function transcribeRecording(
    recordingSourceId: string,
    signal?: AbortSignal,
  ): Promise<TranscriptEvidenceSegment[]> {
    if (signal?.aborted) throw new Error('Transcription was canceled.');
    const repository = await loadRepository();
    const source = await repository.get('source_record', recordingSourceId);
    if (!source || source.sourceKind !== 'audio_recording') {
      throw new Error('Transcript evidence requires a saved audio recording.');
    }
    const existing = await repository.transcripts.listForRecording(source.id);
    if (existing.length > 0) return existing;

    const result = await provider.transcribeRecording({
      recordingId: source.id,
      language: 'ko-KR',
      ...(signal ? { signal } : {}),
    });
    if (signal?.aborted) throw new Error('Transcription was canceled.');
    if (!result.ok) throw new TranscriptRecognitionError(result.error);
    const currentSource = await repository.get('source_record', source.id);
    if (!currentSource || currentSource.sourceKind !== 'audio_recording') {
      throw new Error('The saved recording was removed during transcription.');
    }
    // Another request may have committed while this provider call was running.
    const committed = await repository.transcripts.listForRecording(source.id);
    if (committed.length > 0) return committed;
    const recognizedSegments = result.value.segments ?? [];
    if (recognizedSegments.length === 0) {
      // A supported engine can return no speech; preserve the source without suggesting a hardware failure.
      throw new TranscriptRecognitionError({
        code: 'provider_unavailable',
        message:
          'NO_RECOGNIZED_SPEECH: The on-device speech engine returned no timestamped segments.',
        retryable: true,
      });
    }
    const recordedAt = now().toISOString();
    const segments = recognizedSegments.map((segment, segmentOrdinal) => {
      const audio = transcriptAudioRange(
        segment.startSeconds,
        segment.endSeconds,
        result.value.recordingDurationMs,
      );
      const transcriptId = `${source.id}:segment:${segmentOrdinal}`;
      const effectiveAt = new Date(
        Date.parse(source.effectiveAt) + audio.startMs,
      ).toISOString();
      return {
        id: `${transcriptId}:r1`,
        transcriptId,
        recordingSourceId: source.id,
        segmentOrdinal,
        revision: 1,
        text: segment.text,
        language: result.value.language ?? 'ko-KR',
        recordingDurationMs: result.value.recordingDurationMs,
        audioRange: audio,
        effectiveAt,
        recordedAt,
        ingestedAt: recordedAt,
        provenance: {
          origin: 'derived' as const,
          sourceRecordIds: [source.id],
          source: {
            system: 'Apple Speech',
            sourceIdentifier: result.value.engine,
            sourceVersion: result.value.runtimeVersion,
            productType: 'on-device-speech-transcription',
          },
        },
        reviewState: { status: 'unreviewed' as const },
      };
    });
    if (signal?.aborted) throw new Error('Transcription was canceled.');
    await repository.transcripts.append(segments);
    return repository.transcripts.listForRecording(source.id);
  }

  function transcribe(
    recordingSourceId: string,
    signal?: AbortSignal,
  ): Promise<TranscriptEvidenceSegment[]> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Transcription was canceled.'));
    }
    const active = activeTranscriptions.get(recordingSourceId);
    if (active) return active;
    const pending = transcribeRecording(recordingSourceId, signal).then(
      segments => {
        if (signal?.aborted) throw new Error('Transcription was canceled.');
        // The transcript is already committed; Recap runs independently and recovery retries failures.
        Promise.resolve()
          .then(() =>
            options.onTranscribed?.(
              recordingSourceId,
              segments,
              signal ?? new AbortController().signal,
            ),
          )
          .catch(() => {});
        return segments;
      },
    );
    activeTranscriptions.set(recordingSourceId, pending);
    const clear = () => {
      if (activeTranscriptions.get(recordingSourceId) === pending) {
        activeTranscriptions.delete(recordingSourceId);
      }
    };
    // A rejection handler clears the map without creating an unhandled promise.
    pending.then(clear, clear);
    return pending;
  }

  return {
    async load(recordingSourceId) {
      const repository = await loadRepository();
      let source = recordingSourceId
        ? await repository.get('source_record', recordingSourceId)
        : null;
      if (
        recordingSourceId &&
        (!source || source.sourceKind !== 'audio_recording')
      ) {
        throw new Error('The selected recording source does not exist.');
      }
      if (!source) {
        const sources = (await repository.list('source_record'))
          .filter(candidate => candidate.sourceKind === 'audio_recording')
          .sort(
            (left, right) =>
              Date.parse(right.recordedAt) - Date.parse(left.recordedAt),
          );
        source = sources[0] ?? null;
      }
      if (!source) return null;
      const segments = await repository.transcripts.listForRecording(source.id);
      const transcriptIds = [
        ...new Set(segments.map(segment => segment.transcriptId)),
      ];
      const staleRows = (
        await Promise.all(
          transcriptIds.map(transcriptId =>
            repository.transcripts.listStaleArtifacts(transcriptId),
          ),
        )
      ).flat();
      const staleArtifacts = [
        ...new Map(
          staleRows.map(artifact => [
            `${artifact.kind}:${artifact.id}`,
            artifact,
          ]),
        ).values(),
      ];
      return bindTranscriptReadOwner(
        { source, segments, staleArtifacts },
        repository,
        options.loadRepository,
      );
    },
    transcribe,
    async correct(segmentId, text) {
      const repository = await loadRepository();
      const corrected = await repository.transcripts.correct(
        segmentId,
        text,
        now().toISOString(),
      );
      publishRecapUpdate();
      return corrected;
    },
    play(segment) {
      return playRange(
        segment.recordingSourceId,
        segment.audioRange.startMs,
        segment.audioRange.endMs,
      );
    },
  };
}

/** The singleton outlives the recording screen. Remote processing waits for a foreground consent surface. */
export const transcriptEvidenceService = createTranscriptEvidenceService({
  onTranscribed: completeProductionRecap,
});
