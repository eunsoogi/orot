import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';

/** The native rules for a tool call (`AppleNativeToolRegistry.swift`). A call is
 * held until its result arrives, and a result without a held call is refused.
 * Private Cloud Compute, and a required call on the device, first finish the
 * held reply. A cancel of the held request during that time ends the new one. */
export function pendingAppleCalls(privateCloud: boolean) {
  const held = new Map<string, { requestId: string; finishes: boolean }>();
  const running = new Map<string, () => void>();
  return {
    held: () => held.size,
    cancel(requestId: string) {
      running.get(requestId)?.();
      for (const [callId, call] of held)
        if (call.requestId === requestId) held.delete(callId);
    },
    /** A repeated request keeps its messages but links no call to its result. */
    begin(request: LanguageModelRequest, requestId: string, repeat = false) {
      const result = repeat
        ? undefined
        : request.messages.filter(m => m.role === 'tool').at(-1);
      const previous = result && held.get(result.toolCallId);
      if (result && !previous)
        throw new Error('No pending native callback matches this result.');
      if (result) held.delete(result.toolCallId);
      let stop!: () => void;
      const stopped = new Promise<never>((_, reject) => {
        stop = () => reject(new Error('The native request was cancelled.'));
      });
      stopped.catch(() => undefined);
      running.set(requestId, stop);
      if (previous?.finishes) running.set(previous.requestId, stop);
      return {
        wait: (work: Promise<void>) => Promise.race([work, stopped]),
        end(response?: LanguageModelResponse) {
          running.delete(requestId);
          if (previous) running.delete(previous.requestId);
          for (const call of response?.toolCalls ?? [])
            held.set(call.id, {
              requestId,
              finishes: privateCloud || request.toolChoice === 'required',
            });
        },
      };
    },
  };
}
