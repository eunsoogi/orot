import type { ChatGPTPlanNativeBridge, ChatGPTPlanNativeEvent } from './native-contract';

const opaqueReceipt = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Stage only a local bridge challenge, not authority to reserve or write media. */
export function directPhotoTerminalListener(
  bridge: ChatGPTPlanNativeBridge,
  localReplyId: string | undefined,
  current: () => boolean,
) {
  const echo = bridge.acknowledgePhotoTerminal?.bind(bridge);
  if (!localReplyId || !echo) return;
  let sent = false;
  let sawTerminal = false;
  let requiresPreviewMatch = false;
  let candidate: { receipt: string; text: string } | undefined;
  return {
    start() {
      sent = current();
    },
    observe(event: ChatGPTPlanNativeEvent) {
      if (!sent || event.requestId !== localReplyId || event.type !== 'completed') return;
      const receipt = event.photoTerminalReceipt;
      if (!sawTerminal) requiresPreviewMatch = receipt !== undefined;
      candidate =
        !sawTerminal && current() && typeof receipt === 'string' && opaqueReceipt.test(receipt)
          ? { receipt, text: event.text }
          : undefined;
      sawTerminal = true;
    },
    accept(text: string, preview: string) {
      const claim = candidate;
      candidate = undefined;
      // If this receipt-bearing reply emitted text, a conflicting terminal
      // cannot settle that reply or create a callback for it.
      if (requiresPreviewMatch && preview && preview !== text) return false;
      if (!claim || text !== claim.text || !current()) return;
      // Merely completing a typed response does not authorize an echo.
      // Only the retained local owner can release this single-use callback.
      let pending = true;
      return async (ownerSignal?: AbortSignal) => {
        if (!pending) return;
        pending = false;
        if (!current() || ownerSignal?.aborted) return;
        // Stop still retires the exact native custody after the provider has completed.
        const stop = () => {
          try {
            bridge.cancelResponse(localReplyId);
          } catch {
            // The admitted caption remains committed.
          }
        };
        ownerSignal?.addEventListener('abort', stop, { once: true });
        try {
          await echo(localReplyId, claim.receipt);
        } catch {
          // An optional local echo cannot affect the ordinary caption.
        } finally {
          ownerSignal?.removeEventListener('abort', stop);
        }
      };
    },
  };
}
