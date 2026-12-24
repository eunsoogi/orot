import { AppState } from 'react-native';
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
  const stop = (error?: VoiceState['error'], graceful = false) => {
    if (!call || cleanup) return;
    // Judge the ending while the call still owns its system call.
    const requestGraceful = graceful && input.liveAudioOnly && valid();
    systemCallActive = false;
    toolRequests?.cancel();
    ++epoch;
    const id = call;
    paused = false;
    publish('cleaning');
    cleanup = input.native
      .stop(id, ...(requestGraceful ? ([true] as const) : []))
      .then(
        () => {
          call = null;
          publish(error ? 'error' : 'stopped', error);
        },
        () => publish('error', 'cleanup'),
      )
      .finally(() => {
        cleanup = null;
      });
  };
  const valid = () => !disposed && input.isCurrent();
  // Failed cleanup retains the ID only for Stop retry, not for new provider events.
  const connected = (id: string) =>
    id === call && !cleanup && !disposed && state.phase !== 'error';
  const receives = (id: string) => connected(id) && !paused;
  // A new action epoch fences callbacks, but a valid Live pause/resume still owns the same call.
  const keepCompleted = (id: string, current: number) =>
    call === id &&
    valid() &&
    (current === epoch ||
      (input.liveAudioOnly && !cleanup && state.phase !== 'error'));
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
          if (!valid()) stop('consent');
        },
      }),
    ) ?? (() => {}),
    input.native.onState((id, phase) => {
      if (!receives(id)) return;
      if (!valid()) return stop('consent');
      publish(phase);
    }),
    input.native.onPaused?.(id => {
      if (!input.liveAudioOnly || !receives(id)) return;
      if (!valid()) {
        stop('capture');
        return;
      }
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
      if (!valid()) return stop('consent');
      ++epoch;
      paused = false;
      publish('listening');
    }) ?? (() => {}),
    input.native.onTranscript(event => {
      // Mute silences only the person on a Live call. The assistant is still
      // heard, so its words stay complete on the screen.
      const shows = input.liveAudioOnly ? connected : receives;
      if (shows(event.callId) && valid()) {
        toolRequests?.observe(event);
        input.transcript(event);
      }
    }),
    input.native.onInterrupted((id, routeChanged) => {
      // A muted call that ends while away shows no error, but a new audio route ends every call alike.
      const quiet = !routeChanged && AppState.currentState !== 'active';
      if (id === call) stop(paused && quiet ? undefined : 'provider');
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
        if (!valid()) {
          stop('consent');
          return;
        }
        if (credential.model !== input.model || !credential.apiKey) {
          stop('consent');
          return;
        }
        if (input.liveAudioOnly) {
          if (!credential.preferences) {
            stop('consent');
            return;
          }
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
        // A late permission/network completion must not revive an ended call.
        if (!keepCompleted(id, current)) await input.native.stop(id);
      } catch {
        if (call === id && current === epoch) stop('provider');
      }
    })();
  };
  return {
    start,
    stop: (graceful = false) => stop(undefined, graceful),
    mute() {
      if (!call || cleanup || paused) return;
      if (state.phase === 'authorizing') {
        stop();
        return;
      }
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
        .then(() => {
          if (!keepCompleted(id, current)) return input.native.stop(id);
        })
        .catch(() => {
          if (call === id && current === epoch) stop('capture');
        });
    },
    interrupt() {
      if (call && !cleanup && valid())
        input.native.interrupt(call).catch(() => stop('cleanup'));
    },
    revalidate() {
      if (call && !valid()) stop('consent');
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
