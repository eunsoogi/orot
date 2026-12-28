import { trackLocalActivity } from '../localDataClear/localDataClearActivity';
import { createRealtimeToolRequests } from './realtimeToolRequests';
import type { RealtimeVoiceSessionInput } from './nativeRealtimeVoiceTypes';
import { initialVoiceState, type VoiceState } from './voiceTurn';
import { systemCallLease } from './voiceSystemCall';

let nextCall = 0;

/** A consent grant is scoped to one model and visible conversation, never to saved settings alone. */
export function createRealtimeVoiceSession(input: RealtimeVoiceSessionInput) {
  let toolsEnabled = false;
  let state = initialVoiceState;
  let call: string | null = null;
  let epoch = 0;
  let disposed = false;
  let systemCallActive = false;
  let paused = false;
  let resuming = false;
  let cleanup: Promise<void> | null = null;
  const publish = (phase: VoiceState['phase'], error?: VoiceState['error']) => {
    resuming = false;
    state = { phase, identity: state.identity, ...(error ? { error } : {}) };
    input.changed(state, paused);
  };
  // Consent is named only when it is really gone. A call that lost its route,
  // conversation or foreground is a plain failure and never asks for consent.
  const lose = () => stop(input.consentMissing?.() ? 'consent' : 'provider');
  const stop = (error?: VoiceState['error'], graceful = false) => {
    if (!call || cleanup) return;
    // A failed release is retried behind the error on screen, which stays as it is.
    const retry = !!error && state.phase === 'error';
    // Judge the ending while the call still owns its system call.
    const requestGraceful = graceful && input.liveAudioOnly && valid();
    systemCallActive = false;
    toolRequests?.cancel();
    ++epoch;
    const id = call;
    paused = false;
    if (!retry) publish('cleaning');
    cleanup = input.native
      .stop(id, ...(requestGraceful ? ([true] as const) : []))
      .then(
        () => {
          call = null;
          publish(error ? 'error' : 'stopped', retry ? 'provider' : error);
        },
        () => {
          if (!retry) publish('error', 'cleanup');
        },
      )
      .finally(() => {
        cleanup = null;
      });
  };
  const valid = () => !disposed && input.isCurrent();
  // Failed cleanup retains the ID only for Stop retry, not for new provider events.
  const receives = (id: string, whileMuted = false) =>
    id === call &&
    !cleanup &&
    (whileMuted || !paused) &&
    !disposed &&
    state.phase !== 'error';
  // A new action epoch fences callbacks, but a valid Live pause/resume still owns the same call.
  const keepCompleted = (id: string, current: number) =>
    call === id &&
    valid() &&
    (current === epoch ||
      (input.liveAudioOnly && !cleanup && state.phase !== 'error'));
  // A late completion revives no ended call. One still on screen ends with its state.
  const settle = (id: string, current: number) => {
    if (keepCompleted(id, current)) return;
    if (call !== id || cleanup) return input.native.stop(id);
    lose();
  };
  const toolRequests =
    !input.liveAudioOnly && input.native.tools && input.executeTool
      ? createRealtimeToolRequests({
          native: input.native.tools,
          current: id =>
            toolsEnabled &&
            id === call &&
            !cleanup &&
            !paused &&
            valid() &&
            Boolean(input.toolsCurrent?.()),
          execute: input.executeTool,
        })
      : undefined;
  const subscriptions = [
    trackLocalActivity('voice', () => call !== null),
    input.native.onSystemCall?.(
      systemCallLease({
        owns: id => id === call && !cleanup && !disposed,
        phase: () => state.phase,
        changed: active => {
          systemCallActive = active;
          if (!valid()) lose();
        },
      }),
    ) ?? (() => {}),
    input.native.onState((id, phase) => {
      if (!receives(id)) return;
      if (!valid()) return lose();
      publish(phase);
    }),
    input.native.onPaused?.(id => {
      if (!input.liveAudioOnly || !receives(id)) return;
      if (!valid()) return lose();
      if (
        !resuming &&
        !['listening', 'processing', 'speaking'].includes(state.phase)
      )
        return;
      // Unlike generic state events, this is native's successful system mute receipt.
      ++epoch;
      paused = true;
      publish('stopped');
    }) ?? (() => {}),
    input.native.onResumed?.(id => {
      // The person lifted the mute on the system call screen; native already did it.
      if (id !== call || cleanup || disposed || !paused) return;
      if (!valid()) return lose();
      ++epoch;
      paused = false;
      publish('listening');
    }) ?? (() => {}),
    input.native.onTranscript(event => {
      // A muted Live call is still heard, so its words stay complete on screen.
      if (receives(event.callId, input.liveAudioOnly) && valid()) {
        toolRequests?.observe(event);
        input.transcript(event);
      }
    }),
    input.native.onInterrupted((id, _, ending) => {
      const ended = ending === 'system_end_action' && state.phase !== 'error';
      if (id === call) stop(ended ? undefined : 'provider');
    }),
  ];
  const start = (enableTools = false) => {
    if (!valid() || call || cleanup) return;
    const id = `${input.liveAudioOnly ? 'live' : 'realtime'}-${Date.now()}-${++nextCall}`;
    call = id;
    toolsEnabled = enableTools && Boolean(toolRequests);
    const current = ++epoch;
    state = {
      phase: 'authorizing',
      identity: {
        sessionId: input.sessionId,
        providerId: input.liveAudioOnly ? 'openai-live' : 'openai-realtime',
        turnId: id,
      },
    };
    input.changed(state, paused);
    (async () => {
      try {
        const credential = await input.credentials(id);
        if (call !== id || current !== epoch) return;
        const sameModel = credential.model === input.model;
        if (!valid() || !sameModel || !credential.apiKey) return lose();
        if (input.liveAudioOnly) {
          if (!credential.preferences) return lose();
          await input.native.open(
            id,
            credential.model,
            credential.apiKey,
            '',
            false,
            credential.preferences,
            () => call === id && current === epoch && valid(),
          );
        } else
          await input.native.open(
            id,
            credential.model,
            credential.apiKey,
            'ko-KR',
            ...(toolsEnabled ? ([true] as const) : []),
          );
        await settle(id, current);
      } catch {
        if (call === id && current === epoch) stop('provider');
      }
    })();
  };
  return {
    start,
    stop: (graceful = false) => stop(undefined, graceful),
    /** The call ends, but not because the person ended it. */
    fail: () => stop('provider'),
    mute() {
      if (!call || cleanup || paused) return;
      if (state.phase === 'authorizing') return stop('provider');
      const id = call;
      const current = ++epoch;
      // Only the microphone closes. The system call stays, so the call may go on while away.
      toolRequests?.cancel();
      paused = true;
      publish('cleaning');
      input.native.pause(id).then(
        () => {
          if (call === id && current === epoch) publish('stopped');
        },
        () => {
          if (call === id && current === epoch) stop('cleanup');
        },
      );
    },
    resume() {
      if (!valid() || cleanup) return;
      if (!call) {
        start();
        return;
      }
      if (!paused || state.phase !== 'stopped') return;
      const id = call;
      const current = ++epoch;
      paused = false;
      publish('authorizing');
      resuming = true;
      input.native
        .resume(id)
        .then(() => settle(id, current))
        .catch(() => {
          if (call === id && current === epoch) stop('capture');
        });
    },
    interrupt() {
      if (call && !cleanup && valid())
        input.native.interrupt(call).catch(() => stop('cleanup'));
    },
    revalidate() {
      if (call && !valid()) lose();
    },
    dispose() {
      disposed = true;
      stop();
      toolRequests?.dispose();
      subscriptions.forEach(unsubscribe => unsubscribe());
    },
    isSystemCallActive: () =>
      systemCallActive && !!call && !cleanup && !disposed,
    cancelTools: () => {
      toolRequests?.cancel();
      if (toolsEnabled && call)
        input.native.tools?.cancel(call).catch(() => stop('cleanup'));
    },
    supportsTools: () => Boolean(toolRequests),
    getState: () => state,
  };
}
