import type {
  createRealtimeToolRequests,
  RealtimeToolNative,
} from './realtimeToolRequests';
import type { SystemCallEndReason } from './voiceSystemCall';
import type { VoicePhase, VoiceState } from './voiceTurn';
import type { Preferences } from '../voiceSettings/liveVoicePreferences';

export interface RealtimeTranscript {
  callId: string;
  itemId: string;
  role: 'user' | 'assistant';
  text: string;
  /** Spoken while the app was away and delivered late, only to complete the screen. */
  whileAway?: boolean;
}
export interface NativeRealtimeVoice {
  open(
    id: string,
    model: string,
    key: string,
    language: string,
    enableTools?: boolean,
    preferences?: Preferences,
    isCurrent?: () => boolean,
  ): Promise<void>;
  tools?: RealtimeToolNative;
  stop(id: string, graceful?: boolean): Promise<void>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  interrupt(id: string): Promise<void>;
  onState(listener: (id: string, phase: VoicePhase) => void): () => void;
  onTranscript(listener: (event: RealtimeTranscript) => void): () => void;
  onSystemCall?(
    listener: (callId: string, active: boolean) => void,
  ): () => void;
  onPaused?(listener: (id: string) => void): () => void;
  onResumed?(listener: (id: string) => void): () => void;
  onInterrupted(
    listener: (
      id: string,
      routeChanged?: boolean,
      ending?: SystemCallEndReason,
    ) => void,
  ): () => void;
}

/** What one visible call needs from its owner; `isCurrent` is read on every event. */
export interface RealtimeVoiceSessionInput {
  native: NativeRealtimeVoice;
  toolsCurrent?: () => boolean;
  executeTool?: Parameters<typeof createRealtimeToolRequests>[0]['execute'];
  model: string;
  liveAudioOnly?: boolean;
  sessionId: number;
  credentials: (id: string) => Promise<{
    model: string;
    apiKey: string;
    preferences?: Preferences;
  }>;
  isCurrent: () => boolean;
  /** Why `isCurrent` is false: the consent itself is missing or was withdrawn. */
  consentMissing?: () => boolean;
  changed: (state: VoiceState, paused?: boolean) => void;
  transcript: (event: RealtimeTranscript) => void;
}
