import { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import type { RealtimeTranscript } from './nativeRealtimeVoiceTypes';

const lineLimit = 200;

type SpokenLine = Readonly<{ id: string; text: string }>;
type Delegation = Omit<
  Parameters<typeof bindOwnedLiveFinalizedRequest>[0]['owner'],
  'inputId'
>;

/**
 * What the user said on one call, as the app transcribed it. The provider
 * reports no end of an utterance, so the app finalizes the newest line itself:
 * it freezes that line when the model answers it with a tool call. Any later
 * word of the user ends that request, as native ends the tool round.
 */
export function liveSpokenRequests() {
  let callId: string | undefined;
  let lines: readonly SpokenLine[] = [];
  return {
    observe({ callId: call, itemId: id, role, text }: RealtimeTranscript) {
      if (role !== 'user') return;
      if (call !== callId) {
        callId = call;
        lines = [];
      }
      lines = [...lines.filter(line => line.id !== id), { id, text }].slice(
        -lineLimit,
      );
    },
    clear() {
      callId = undefined;
      lines = [];
    },
    /** Bind the newest line as the exact request behind one tool call. */
    finalize(delegation: Delegation, signal: AbortSignal) {
      const spoken = lines;
      const latest = spoken.at(-1);
      if (!latest || delegation.callId !== callId) return;
      const owner = Object.freeze({ ...delegation, inputId: latest.id });
      const utterance = bindOwnedLiveFinalizedRequest({
        kind: 'confirmed-user-request',
        owner,
        request: latest.text,
        signal,
        activeRequest: () => (lines === spoken ? owner : undefined),
      });
      return (
        utterance && { owner, utterance, lines: spoken.map(line => line.text) }
      );
    },
  };
}

export type LiveSpokenRequests = ReturnType<typeof liveSpokenRequests>;
