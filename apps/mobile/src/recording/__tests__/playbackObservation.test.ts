import {
  observedPlaybackService,
  observedSyntheticPlaybackService,
  type PlaybackObservation,
} from '../../../e2e/transcription/playbackObservation';
import type {
  RecordingPlaybackRange,
  RecordingPlaybackService,
  RecordingPlaybackState,
} from '../recordingTypes';

test('synthetic play registers the owner before forwarding a real seek and stop', async () => {
  const owner = Symbol('synthetic saved detail');
  const nativeSeek = jest.fn(async () => true);
  const nativeStop = jest.fn(async () => {});
  let finish!: (range: RecordingPlaybackRange) => void;
  const syntheticPlay = jest.fn(
    () =>
      new Promise<RecordingPlaybackRange>(resolve => {
        finish = resolve;
      }),
  );
  const service = observedSyntheticPlaybackService(
    {
      playRange: jest.fn(),
      seekPlayback: nativeSeek,
      stopPlayback: nativeStop,
    },
    syntheticPlay,
    undefined,
    jest.fn(),
  );
  const playing = service.playRange('fixture', 0, 2000, owner);
  await expect(
    service.seekPlayback?.('fixture', 'token', 1200, Symbol()),
  ).resolves.toBe(false);
  expect(nativeSeek).not.toHaveBeenCalled();
  await expect(
    service.seekPlayback?.('fixture', 'token', 1200, owner),
  ).resolves.toBe(true);
  expect(nativeSeek).toHaveBeenCalledWith('fixture', 'token', 1200);
  await service.stopPlayback?.(owner);
  expect(nativeStop).toHaveBeenCalledTimes(1);
  finish({ startMs: 0, endMs: 2000, actualStartMs: 0 });
  await expect(playing).rejects.toThrow(
    'Native playback completion evidence is missing',
  );
});

function fixture(seekPlayback?: RecordingPlaybackService['seekPlayback']) {
  let event: ((state: RecordingPlaybackState) => void) | undefined;
  let complete: (value: RecordingPlaybackRange) => void = () => {};
  const completions: Array<(value: RecordingPlaybackRange) => void> = [];
  let fail: (error: Error) => void = () => {};
  let latest: PlaybackObservation | undefined;
  const service = observedPlaybackService(
    {
      seekPlayback,
      subscribePlayback(listener) {
        event = listener;
        return () => {
          event = undefined;
        };
      },
      playRange: () =>
        new Promise((resolve, reject) => {
          complete = resolve;
          completions.push(resolve);
          fail = reject;
        }),
    },
    value => {
      latest = value;
    },
  );
  service.subscribePlayback?.(() => {});
  return {
    service,
    complete: (value: RecordingPlaybackRange) => complete(value),
    completeGeneration(index: number, value: RecordingPlaybackRange) {
      const resolve = completions[index];
      if (!resolve) throw new Error('Missing pending native playback');
      resolve(value);
    },
    fail: (error: Error) => fail(error),
    latest: () => latest,
    event: (positionMs: number, recordingId = 'saved') =>
      event?.({
        status: 'playing',
        recordingId,
        positionMs,
        durationMs: 2585,
      }),
  };
}

test('late UI consumption retains real progress and distinguishes explicit stop from natural end', async () => {
  const value = fixture();
  for (const completion of ['stopped', 'completed'] as const) {
    const playing = value.service.playRange('saved', 0, 2585);
    value.event(1100);
    // Subsequent loop/reset events cannot erase an already observed real player position.
    value.event(0);
    value.complete({
      startMs: 0,
      endMs: 2585,
      actualStartMs: 0,
      actualEndMs: 2585,
      completion,
    });
    await playing;
    expect(value.latest()).toMatchObject({
      phase: completion,
      nativePlaying: true,
      maximumPositionMs: 1100,
    });
    // Reading long after completion retains the same terminal evidence; no live one-second UI window is required.
    await Promise.resolve();
    expect(value.latest()?.phase).toBe(completion);
  }
});

test('a pending native operation is not reported as completed and errors remain failed', async () => {
  const value = fixture();
  const playing = value.service.playRange('saved', 0, 2585);
  await Promise.resolve();
  expect(value.latest()?.phase).toBe('requested');
  const error = new Error('Actual native decode failure');
  value.fail(error);
  await expect(playing).rejects.toBe(error);
  expect(value.latest()?.phase).toBe('failed');
});

test('a resolved promise without real native start and completion evidence is a failure', async () => {
  const value = fixture();
  const playing = value.service.playRange('saved', 0, 2585);
  value.complete({ startMs: 0, endMs: 2585, actualStartMs: 0 });
  await expect(playing).rejects.toThrow(
    'Native playback completion evidence is missing',
  );
  expect(value.latest()?.phase).toBe('failed');
});

test('another source cannot supply the native start evidence for a completed promise', async () => {
  const value = fixture();
  const playing = value.service.playRange('saved', 0, 2585);
  value.event(1100, 'another-recording');
  expect(value.latest()).toMatchObject({
    phase: 'requested',
    nativePlaying: false,
    maximumPositionMs: 0,
  });
  value.complete({
    startMs: 0,
    endMs: 2585,
    actualStartMs: 0,
    actualEndMs: 2585,
    completion: 'completed',
  });
  await expect(playing).rejects.toThrow(
    'Native playback completion evidence is missing',
  );
  expect(value.latest()?.phase).toBe('failed');
});

test('records the actual selected source and native seek response', async () => {
  let latest: PlaybackObservation | undefined;
  const seekPlayback = jest.fn(async () => true);
  const service = observedPlaybackService(
    { playRange: jest.fn(), seekPlayback },
    value => {
      latest = value;
    },
  );
  await expect(service.seekPlayback?.('saved', 'token', 1200)).resolves.toBe(
    true,
  );
  expect(seekPlayback).toHaveBeenCalledWith('saved', 'token', 1200, undefined);
  expect(latest?.seek).toEqual({
    recordingId: 'saved',
    positionMs: 1200,
    accepted: true,
  });
});

test('a superseded generation cannot settle or fail the active observation', async () => {
  const value = fixture();
  const previous = value.service.playRange('saved', 0, 2585);
  const active = value.service.playRange('saved', 0, 2585);
  value.event(1100);
  // The previous real native promise may settle late, after the next request starts.
  value.completeGeneration(0, {
    startMs: 0,
    endMs: 2585,
    actualStartMs: 0,
    actualEndMs: 2585,
    completion: 'completed',
  });
  await expect(previous).rejects.toThrow('Playback observation was superseded');
  expect(value.latest()).toMatchObject({
    generation: 2,
    phase: 'requested',
    nativePlaying: true,
    maximumPositionMs: 1100,
  });
  value.complete({
    startMs: 0,
    endMs: 2585,
    actualStartMs: 0,
    actualEndMs: 1200,
    completion: 'stopped',
  });
  await active;
  expect(value.latest()).toMatchObject({ generation: 2, phase: 'stopped' });
});

test('a seek response from a previous play of the same recording cannot become current proof', async () => {
  let finishSeek: (accepted: boolean) => void = () => {};
  const value = fixture(
    async () =>
      new Promise(resolve => {
        finishSeek = resolve;
      }),
  );
  const previous = value.service.playRange('saved', 0, 2585);
  const seek = value.service.seekPlayback?.('saved', 'previous-token', 1200);
  const active = value.service.playRange('saved', 0, 2585);
  value.event(250);

  finishSeek(true);
  await expect(seek).resolves.toBe(true);
  expect(value.latest()).toMatchObject({ generation: 2, positionMs: 250 });
  expect(value.latest()?.seek).toBeUndefined();

  const stopped = {
    startMs: 0,
    endMs: 2585,
    actualStartMs: 0,
    actualEndMs: 250,
    completion: 'stopped',
  } as const;
  value.completeGeneration(0, stopped);
  await expect(previous).rejects.toThrow('Playback observation was superseded');
  value.complete(stopped);
  await expect(active).resolves.toEqual(stopped);
});
