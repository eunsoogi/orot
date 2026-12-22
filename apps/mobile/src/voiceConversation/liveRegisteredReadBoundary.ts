import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { reviewLiveRegisteredRead } from '../voiceSettings/liveRegisteredReadConsent';

type Decision = Awaited<ReturnType<typeof reviewLiveRegisteredRead>>;

/** Admit a registered read only for the exact request that was reviewed. Keep
 * the denial reason on this turn, outside the graph's transferable evidence,
 * so a graph fallback after a declined read never becomes a wire result. */
export function registeredReadBoundary() {
  let blocked: Exclude<Decision['status'], 'allowed'> | undefined;
  return {
    blockedRead: () => blocked,
    check(decision: Decision, request: EvidenceSearchRequest) {
      if (decision.status === 'allowed' && decision.request === request)
        return { current: decision.current };
      blocked = decision.status === 'allowed' ? 'mismatch' : decision.status;
      return false as const;
    },
  };
}
