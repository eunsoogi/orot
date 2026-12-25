import type { RealtimeTranscript } from './nativeRealtimeVoiceTypes';

const sameLine = (a: RealtimeTranscript, b: RealtimeTranscript) =>
  a.callId === b.callId && a.itemId === b.itemId && a.role === b.role;

/** Replace a grown transcript line. A call that stays in front keeps the newest
 * few lines. Once words arrived from outside the app, every line stays: the
 * person has not read them yet, and they must not push out what was shown.
 * Native bounds how many can arrive. */
export const withTranscript = (
  prior: readonly RealtimeTranscript[],
  event: RealtimeTranscript,
): RealtimeTranscript[] => {
  const whileAway =
    event.whileAway || prior.find(item => sameLine(item, event))?.whileAway;
  const lines = [
    ...prior.filter(item => !sameLine(item, event)),
    {
      ...event,
      text: event.text.slice(0, 12000),
      ...(whileAway ? { whileAway } : {}),
    },
  ];
  return lines.some(line => line.whileAway) ? lines : lines.slice(-20);
};
