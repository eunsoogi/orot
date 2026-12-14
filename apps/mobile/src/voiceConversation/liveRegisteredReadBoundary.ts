import type {
  LiveDelegation,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';
import type { reviewLiveRegisteredRead } from '../voiceSettings/liveRegisteredReadConsent';

type Decision = Awaited<ReturnType<typeof reviewLiveRegisteredRead>>;
type Connection = Readonly<{
  callId: string;
  sessionId: string;
  socketEpoch: string;
}>;
type Owner = LiveDelegation & { readonly socketEpoch?: string };
type Denial = 'missing' | 'revoked' | 'insufficient';
type Input = Readonly<{ id: symbol; current(): boolean }>;

/** Only a trusted confirmation owner may link a submission to delegations.
 * No text, timestamps or wire IDs participate in issuing the local identity.
 * A missing confirmation source leaves all ordinary Live batches unclassified. */
export function liveConfirmedInputs(
  connection: Connection,
  active: () => boolean,
) {
  const { callId, sessionId, socketEpoch } = connection;
  const matches = (owner: Owner) =>
    active() &&
    !!callId &&
    !!sessionId &&
    !!socketEpoch &&
    owner.callId === callId &&
    owner.sessionId === sessionId &&
    owner.socketEpoch === socketEpoch;
  const links = new Map<string, symbol | null>();
  let latest: Input | undefined;
  return {
    confirm(signal: AbortSignal) {
      if (!active() || signal.aborted) return;
      const input: Input = Object.freeze({
        id: Symbol(),
        current: () => latest === input && !signal.aborted && active(),
      });
      latest = input;
      return (owner: Owner) => {
        if (!matches(owner) || !owner.delegationId || !input.current()) return;
        const prior = links.get(owner.delegationId);
        // Conflicting claims must never reassign a prior delegation.
        links.set(
          owner.delegationId,
          prior === undefined || prior === input.id ? input.id : null,
        );
      };
    },
    resolve(owner: Owner) {
      const key = owner.delegationId;
      const input = latest;
      if (!input?.current() || links.get(key) !== input.id || !matches(owner))
        return;
      return {
        id: input.id,
        current: () =>
          input.current() && links.get(key) === input.id && matches(owner),
      };
    },
  };
}

export type RegisteredReadHandling = {
  inputs: ReturnType<typeof liveConfirmedInputs>;
  onDenial(input: symbol, reason: Denial): void;
};

/** Capture the link at admission, never after an asynchronous lookup. Keep
 * only the reason on this turn, outside the graph's transferable evidence. */
export function registeredReadBoundary(
  owner: Owner,
  available: () => Promise<boolean>,
  handling?: RegisteredReadHandling,
) {
  const input = handling?.inputs.resolve(owner);
  let blocked: Exclude<Decision['status'], 'allowed'> | undefined;
  return {
    blockedRead: () => blocked,
    async check(decision: Decision, request: EvidenceSearchRequest) {
      if (decision.status === 'allowed' && decision.request === request)
        return { current: decision.current };
      const reason =
        decision.status === 'allowed' ? 'mismatch' : decision.status;
      blocked = reason;
      if (
        handling &&
        input &&
        (reason === 'missing' ||
          reason === 'revoked' ||
          reason === 'insufficient') &&
        'request' in decision &&
        decision.request === request
      ) {
        const current = () =>
          input.current() && decision.current() && !request.signal.aborted;
        try {
          if (current() && (await available()) === true && current())
            handling.onDenial(input.id, reason);
        } catch {
          // A failed local check or handler cannot authorize any result.
        }
      }
      return false as const;
    },
  };
}
