import type { LiveCommonRegistration } from './nativeLiveCommonConversation';
import {
  createVoiceStopReceipts,
  type CaptureVoiceEndReceipt,
} from './voiceStopReceipts';
import type { RealtimeToolRequest } from './realtimeToolRequests';
import type {
  NativeRealtimeVoice,
  RealtimeTranscript,
} from './nativeRealtimeVoiceTypes';
import { NativeEventEmitter } from 'react-native';
import { systemCallEndReason } from './voiceSystemCall';
import { createVoiceEventSubscriber } from './voiceNativeEvents';
import { optionalVoiceRealtimeModule } from './voiceRealtimeModule';
import {
  captureObservedVoiceCloseAuthority,
  splitLiveVoiceClose,
} from './observedVoiceCaptions';
import type { VoicePhase } from './voiceTurn';
import { traceVoiceCaptionClose } from './voiceCaptionCloseDiagnostics';
import {
  hasLiveVoiceRuntime,
  hasRealtimeVoiceRuntime,
} from '../voiceSettings/voiceRuntimeCapability';

// Survives screen disposal: a failed release must be retried before any newer call opens.
const pendingCleanup = createVoiceStopReceipts();
const openingCalls = new Map<string, { cancelled: boolean }>();

export type {
  NativeRealtimeVoice,
  RealtimeTranscript,
} from './nativeRealtimeVoiceTypes';

/** Only transcripts/status cross the event bridge; native code owns PCM and transport. */
export function nativeRealtimeVoice(): NativeRealtimeVoice | null {
  return nativeOwnedVoice(false);
}

export function nativeLiveVoice(
  captureEnd?: CaptureVoiceEndReceipt,
  commonRegistration?: (callId: string) => LiveCommonRegistration | undefined,
): NativeRealtimeVoice | null {
  return nativeOwnedVoice(true, captureEnd, commonRegistration);
}

function nativeOwnedVoice(
  live: boolean,
  captureEnd?: CaptureVoiceEndReceipt,
  commonRegistration?: (callId: string) => LiveCommonRegistration | undefined,
): NativeRealtimeVoice | null {
  const module = optionalVoiceRealtimeModule();
  if (!(live ? hasLiveVoiceRuntime() : hasRealtimeVoiceRuntime())) return null;
  const events = new NativeEventEmitter(module);
  const subscribe = createVoiceEventSubscriber(events);
  let voiceEnd:
    | {
        id: string;
        receive: ReturnType<CaptureVoiceEndReceipt>;
        captionsCurrent: () => boolean;
      }
    | undefined;
  const stop = async (id: string, graceful = false) => {
    const opening = openingCalls.get(id);
    if (opening) opening.cancelled = true;
    const previous = voiceEnd?.id === id ? voiceEnd : undefined;
    await pendingCleanup.stop(
      id,
      () =>
        live && graceful && typeof module.closeLiveCall === 'function'
          ? module.closeLiveCall(id)
          : module.stopRealtimeCall(id),
      previous?.receive &&
        (result => {
          // Every ending returns the captions received so far, not only a
          // confirmed close. The witness below still decides whether to save.
          const close = live ? splitLiveVoiceClose(result, id) : undefined;
          const authorized = previous.captionsCurrent();
          if (live)
            traceVoiceCaptionClose(
              'bridge_packet',
              !close?.captions
                ? 'unavailable'
                : authorized
                  ? 'authorized'
                  : 'authority_lost',
            );
          return previous.receive?.(
            close?.duration ?? result,
            authorized ? close?.captions : undefined,
            previous.captionsCurrent,
          );
        }),
    );
    if (voiceEnd === previous) voiceEnd = undefined;
  };
  return {
    open: async (
      id,
      model,
      key,
      language,
      enableTools = false,
      preferences,
      isCurrent,
    ) => {
      const opening = { cancelled: false };
      openingCalls.set(id, opening);
      try {
        for (const previous of pendingCleanup.pendingIds())
          await stop(previous);
        if (opening.cancelled) throw new Error('Voice call cancelled');
        if (live) {
          if (!preferences || enableTools || !isCurrent?.())
            throw new Error('Expected audio-only Live settings');
          voiceEnd = {
            id,
            receive: captureEnd?.(id),
            captionsCurrent: captureObservedVoiceCloseAuthority(),
          };
          const common = commonRegistration?.(id);
          await module.openLiveCall(id, model, key, {
            language: 'auto',
            voice: preferences.voice,
            ...(common ? { commonToolsRegistration: common } : {}),
          });
        } else {
          await module.openRealtimeCall(id, model, key, language, enableTools);
        }
      } finally {
        if (openingCalls.get(id) === opening) openingCalls.delete(id);
      }
    },
    ...(!live &&
    typeof module.resolveRealtimeToolCall === 'function' &&
    typeof module.cancelRealtimeTools === 'function'
      ? {
          tools: {
            cancel: (id: string) => module.cancelRealtimeTools(id),
            onToolCall: (listener: (request: RealtimeToolRequest) => void) =>
              subscribe('VoiceRealtimeToolCall', event => {
                if (
                  ['callId', 'responseId', 'toolCallId', 'inputItemId'].every(
                    key =>
                      typeof event[key] === 'string' &&
                      /^[A-Za-z0-9_-]{1,128}$/.test(event[key] as string),
                  )
                )
                  listener(event as unknown as RealtimeToolRequest);
              }),
            onToolCancelled: (listener: (id: string, tool: string) => void) =>
              subscribe('VoiceRealtimeToolCancelled', event => {
                if (
                  typeof event.callId === 'string' &&
                  typeof event.toolCallId === 'string'
                )
                  listener(event.callId, event.toolCallId);
              }),
            resolveToolCall: (request: RealtimeToolRequest, output: string) =>
              module.resolveRealtimeToolCall(
                request.callId,
                request.toolCallId,
                request.responseId,
                output,
              ),
          },
        }
      : {}),
    stop,
    pause: id => module.pauseRealtimeCall(id),
    resume: id => module.resumeRealtimeCall(id),
    interrupt: id => module.interruptRealtimeOutput(id),
    onState: listener =>
      subscribe('VoiceRealtimeState', event => {
        if (
          typeof event.callId === 'string' &&
          ['authorizing', 'listening', 'processing', 'speaking'].includes(
            String(event.phase),
          )
        )
          listener(event.callId, event.phase as VoicePhase);
      }),
    onTranscript: listener =>
      subscribe('VoiceRealtimeTranscript', event => {
        if (
          typeof event.callId === 'string' &&
          typeof event.itemId === 'string' &&
          typeof event.text === 'string' &&
          ['user', 'assistant'].includes(String(event.role))
        )
          listener(event as unknown as RealtimeTranscript);
      }),
    onSystemCall: listener =>
      subscribe('VoiceRealtimeSystemCall', event => {
        if (
          typeof event.callId === 'string' &&
          typeof event.active === 'boolean'
        )
          listener(event.callId, event.active);
      }),
    ...(live
      ? {
          onPaused: (listener: (id: string) => void) =>
            subscribe('VoiceRealtimePaused', event => {
              if (typeof event.callId === 'string') listener(event.callId);
            }),
          onResumed: (listener: (id: string) => void) =>
            subscribe('VoiceRealtimeResumed', event => {
              if (typeof event.callId === 'string') listener(event.callId);
            }),
        }
      : {}),
    onInterrupted: listener =>
      subscribe('VoiceRealtimeInterrupted', event => {
        if (typeof event.callId !== 'string') return;
        const ending = systemCallEndReason(event);
        if (ending) listener(event.callId, false, ending);
        else listener(event.callId, event.routeChanged === true);
      }),
  };
}
