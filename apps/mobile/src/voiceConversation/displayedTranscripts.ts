import type { RealtimeTranscript } from './nativeRealtimeVoiceTypes';

const sameLine = (a: RealtimeTranscript, b: RealtimeTranscript) =>
  a.callId === b.callId && a.itemId === b.itemId && a.role === b.role;

/** Replace a grown transcript line and keep the newest few on the call. */
export const withTranscript = (
  prior: readonly RealtimeTranscript[],
  event: RealtimeTranscript,
): RealtimeTranscript[] =>
  [
    ...prior.filter(item => !sameLine(item, event)),
    { ...event, text: event.text.slice(0, 12000) },
  ].slice(-20);
