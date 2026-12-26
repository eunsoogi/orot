import type { AgentMemoryService } from '@orot/agent-memory';
import type { SourceRecord } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import { isSourceDeletionStopped } from '../storage/stoppedSourceDeletions';
import type { SourceMemoryDeletionResult } from '../memory/removeSourceWithMemory';
import type { RecordingDeletionTimingProbe } from './recordingDeletionTiming';
import type {
  RecordingAudioDeletion,
  RecordingDeletionResult,
} from './recordingLibraryServiceTypes';
import {
  finishRecordingDeletionTiming,
  withRecordingDeletionTiming,
} from './recordingDeletionTiming';
import { RecordingPartialDeletionError } from './recordingDeletionFailure';

type SourceRemover = (
  sourceId: string,
  memory: AgentMemoryService,
  timingProbe?: RecordingDeletionTimingProbe,
  repository?: RecordRepository,
  verifySource?: (source: SourceRecord) => void,
) => Promise<SourceMemoryDeletionResult>;

interface RecordingDeletionOperationDependencies {
  readonly loadRepository: () => Promise<RecordRepository>;
  readonly openMemory: () => Promise<AgentMemoryService>;
  readonly removeSource: SourceRemover;
  readonly audioDeletion: RecordingAudioDeletion;
  readonly ensureStopped: () => Promise<void>;
}

const audioMissing = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'RECORDING_FILE_MISSING';

/** Hides the audio. A stopped deletion can have left it hidden: show it first,
 * then hide it again. False: a stopped deletion has no file any more, because
 * a restored backup never holds a hidden one. */
async function stageAudio(
  repository: RecordRepository,
  sourceId: string,
  audio: RecordingAudioDeletion,
) {
  try {
    await audio.stage(sourceId);
    return true;
  } catch (error) {
    if (!audioMissing(error)) throw error;
  }
  await audio.restore(sourceId).catch(() => undefined);
  try {
    await audio.stage(sourceId);
    return true;
  } catch (error) {
    if (
      audioMissing(error) &&
      (await isSourceDeletionStopped(repository, sourceId))
    )
      return false;
    throw error;
  }
}

/** Times the existing ordered delete cascade without changing its recovery decisions. */
export async function performRecordingDeletion(
  sourceId: string,
  timingProbe: RecordingDeletionTimingProbe | undefined,
  dependencies: RecordingDeletionOperationDependencies,
  onCommitted?: (repository: RecordRepository) => void,
  verifySource?: (source: SourceRecord) => void,
): Promise<RecordingDeletionResult> {
  const {
    loadRepository,
    openMemory,
    removeSource,
    audioDeletion,
    ensureStopped,
  } = dependencies;

  try {
    const repository = await withRecordingDeletionTiming(
      timingProbe,
      'source-read',
      async () => {
        const loaded = await loadRepository();
        const source = await loaded.get('source_record', sourceId);
        if (!source || source.sourceKind !== 'audio_recording') {
          throw new Error('The selected recording is no longer available.');
        }
        return loaded;
      },
    );
    await withRecordingDeletionTiming(timingProbe, 'stop-check', ensureStopped);
    const staged = await withRecordingDeletionTiming(
      timingProbe,
      'audio-staging',
      () => stageAudio(repository, sourceId, audioDeletion),
    );

    let sourceRemoved = false;
    try {
      const memory = await withRecordingDeletionTiming(
        timingProbe,
        'memory-open',
        openMemory,
      );
      const result = await removeSource(
        sourceId,
        memory,
        timingProbe,
        repository,
        ...(verifySource ? [verifySource] : []),
      );
      if (!result.sourceDeleted) {
        const remaining = await repository.get('source_record', sourceId);
        if (
          result.memoriesDeleted > 0 &&
          remaining?.id === sourceId &&
          remaining.sourceKind === 'audio_recording'
        ) {
          throw new RecordingPartialDeletionError(
            'Recording retained after memory deletion.',
          );
        }
        // An unconfirmed transaction must not become a success on a missing row.
        if (result.sourceFailure) throw result.sourceFailure.cause;
        sourceRemoved = remaining === null;
        if (!sourceRemoved) {
          throw new Error('The recording source could not be removed.');
        }
      } else {
        sourceRemoved = true;
      }
    } catch (error) {
      // Restore staged audio unless the existing cascade confirmed source deletion.
      if (!sourceRemoved && staged) {
        await withRecordingDeletionTiming(timingProbe, 'audio-cleanup', () =>
          audioDeletion.restore(sourceId),
        );
      }
      throw error;
    }

    // The source and lineage cascade finished. Only presentation may observe
    // this receipt; cleanup and the audio queue continue to own the staged file.
    try {
      onCommitted?.(repository);
    } catch {
      // A visual observer must not trigger restore or stop post-commit cleanup.
    }

    let audioCleanupPending = false;
    try {
      await withRecordingDeletionTiming(timingProbe, 'audio-cleanup', () =>
        audioDeletion.commit(sourceId),
      );
    } catch {
      // Keep staged audio hidden; list/relaunch reconciliation owns this recovery.
      audioCleanupPending = true;
    }
    finishRecordingDeletionTiming(timingProbe, 'success');
    return { audioCleanupPending };
  } catch (error) {
    finishRecordingDeletionTiming(timingProbe, 'failure');
    throw error;
  }
}
