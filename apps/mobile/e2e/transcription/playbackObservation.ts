import type {
  RecordingPlaybackRange,
  RecordingPlaybackService,
} from '../../src/recording/recordingTypes';
import { createRecordingPlaybackOwner } from '../../src/recording/recordingPlaybackOwner';

/** Synthetic play uses its own native entry, so its seek and stop must share that play's owner. */
export function observedSyntheticPlaybackService(
  native: RecordingPlaybackService,
  playRange: RecordingPlaybackService['playRange'],
  readDuration: RecordingPlaybackService['readDuration'],
  publish: (observation: PlaybackObservation) => void,
): RecordingPlaybackService {
  return observedPlaybackService(
    {
      ...native,
      ...createRecordingPlaybackOwner({ ...native, playRange }),
      readDuration,
    },
    publish,
  );
}

export interface PlaybackObservation {
  readonly generation: number;
  readonly phase: 'ready' | 'requested' | 'completed' | 'stopped' | 'failed';
  readonly nativePlaying: boolean;
  readonly maximumPositionMs: number;
  readonly positionMs?: number;
  readonly recordingId?: string;
  readonly seek?: {
    readonly recordingId: string;
    readonly positionMs: number;
    readonly accepted: boolean;
  };
  readonly range?: RecordingPlaybackRange;
  readonly error?: string;
}

/** Retains real native events and terminal promises for a slow observer; it never synthesizes playback or success. */
export function observedPlaybackService(
  native: RecordingPlaybackService,
  publish: (observation: PlaybackObservation) => void,
): RecordingPlaybackService {
  let activeRecordingId: string | null = null;
  let observation: PlaybackObservation = {
    generation: 0,
    phase: 'ready',
    nativePlaying: false,
    maximumPositionMs: 0,
  };
  const update = (value: Partial<PlaybackObservation>) => {
    observation = { ...observation, ...value };
    publish(observation);
  };
  return {
    ...native,
    subscribePlayback(listener) {
      if (!native.subscribePlayback)
        throw new Error('Native playback observations are unavailable');
      return native.subscribePlayback(state => {
        if (
          state.status === 'playing' &&
          state.recordingId === activeRecordingId &&
          observation.phase === 'requested'
        ) {
          update({
            nativePlaying: true,
            positionMs: state.positionMs,
            recordingId: state.recordingId ?? undefined,
            maximumPositionMs: Math.max(
              observation.maximumPositionMs,
              state.positionMs,
            ),
          });
        }
        listener(state);
      });
    },
    async seekPlayback(recordingId, seekID, positionMs, owner) {
      if (!native.seekPlayback) return false;
      const generation = observation.generation;
      const accepted = await native.seekPlayback(
        recordingId,
        seekID,
        positionMs,
        owner,
      );
      // A late native receipt must not supply seek evidence for a new play of the same recording.
      if (generation === observation.generation)
        update({ seek: { recordingId, positionMs, accepted } });
      return accepted;
    },
    async playRange(recordingId, startMs, endMs, owner) {
      activeRecordingId = recordingId;
      observation = {
        generation: observation.generation + 1,
        phase: 'requested',
        nativePlaying: false,
        maximumPositionMs: 0,
      };
      publish(observation);
      const generation = observation.generation;
      try {
        // Forward the same route owner as seek and stop so instrumentation remains transparent.
        const range = await native.playRange(
          recordingId,
          startMs,
          endMs,
          owner,
        );
        if (generation !== observation.generation)
          throw new Error('Playback observation was superseded');
        if (
          !observation.nativePlaying ||
          (range.completion !== 'completed' &&
            range.completion !== 'stopped') ||
          !Number.isFinite(range.actualEndMs)
        ) {
          throw new Error('Native playback completion evidence is missing');
        }
        update({ phase: range.completion, range });
        return range;
      } catch (failure) {
        if (generation === observation.generation)
          update({ phase: 'failed', error: String(failure) });
        throw failure;
      }
    },
  };
}
