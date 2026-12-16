import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';

type Phase = 'active' | 'inactive' | 'background';

export function installSummaryProtection() {
  return installReportProtection().protect;
}

/** Keep the native phase separate from AppState so a late foreground
 * notification cannot mask a transient change to a painted report. */
export function installReportProtection() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  let phase: Phase = 'active';
  const probe = jest.fn(async () => available);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => phase,
    protectedDataAvailable: probe,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return {
    probe,
    phase(next: Phase, notify = true) {
      phase = next;
      if (notify)
        for (const watch of [...watchers])
          watch({ kind: next === 'active' ? 'foreground' : 'phase' });
    },
    protect(next: boolean, updateScene?: () => void) {
      available = next;
      updateScene?.();
      for (const watch of [...watchers])
        watch({ kind: 'protectedData', available: next });
    },
  };
}
