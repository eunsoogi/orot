import { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import { conversationChangeBatch } from '../storage/conversationChangeBatch';
import type { RealtimeTranscript } from './nativeRealtimeVoiceTypes';

const lineLimit = 200;

type SpokenLine = Readonly<{ id: string; text: string }>;
type ChangeBatch = ReturnType<typeof conversationChangeBatch>;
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
  let assistant: string | undefined;
  const batches = new Map<string, ChangeBatch>();
  let prior: { answer: string; wrote: () => boolean } | undefined;
  const clear = () => {
    callId = undefined;
    lines = [];
    assistant = prior = undefined;
    batches.clear();
  };
  return {
    observe({ callId: call, itemId: id, role, text }: RealtimeTranscript) {
      if (call !== callId) {
        clear();
        callId = call;
      }
      if (role === 'assistant') {
        assistant = text;
        return;
      }
      const latest = lines.at(-1);
      if (latest?.id === id && latest.text === text) return;
      if (latest?.id !== id) {
        const previous = latest ? batches.get(latest.id) : undefined;
        prior =
          assistant && latest
            ? { answer: assistant, wrote: () => previous?.didWrite() === true }
            : undefined;
        assistant = undefined;
      }
      // Keep the same batch when one utterance ID receives caption refinements
      // so punctuation or whitespace updates cannot reset the per-utterance limit.
      lines = [...lines.filter(line => line.id !== id), { id, text }].slice(
        -lineLimit,
      );
      if (batches.size > lineLimit) {
        const kept = new Set(lines.map(line => line.id));
        for (const key of batches.keys())
          if (!kept.has(key)) batches.delete(key);
      }
    },
    clear,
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
      if (!utterance) return;
      let batch = batches.get(latest.id);
      if (!batch) {
        batch = conversationChangeBatch(latest.text);
        batches.set(latest.id, batch);
      }
      return {
        owner,
        utterance,
        lines: spoken.map(line => line.text),
        prior,
        batch,
      };
    },
  };
}

export type LiveSpokenRequests = ReturnType<typeof liveSpokenRequests>;
