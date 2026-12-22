import type { MultiAgentWorkflowOptions } from './contracts';
import { sameLiveDelegation, type LiveDelegation } from './ownedLiveConversationTools';

export type StoredTargetRequest = Readonly<{
  kind: 'stored-target';
  owner: LiveDelegation;
  toolId: string;
  current(): boolean;
}>;

const issued = new WeakSet<StoredTargetRequest>();

/** A call has no finalized user text. The app may still admit the one local
 * action whose target it resolved from its own stored records and whose exact
 * original the user approves on screen. No request text is ever inferred. */
export function bindOwnedLiveStoredTarget(input: {
  readonly owner: LiveDelegation;
  readonly toolId: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
}): StoredTargetRequest | undefined {
  const { toolId, signal } = input;
  const { callId, sessionId, delegationId, responseId } = input.owner;
  const current = () => !signal.aborted && input.current() === true;
  if (!toolId.trim() || !current()) return;
  const receipt: StoredTargetRequest = Object.freeze({
    kind: 'stored-target',
    owner: Object.freeze({ callId, sessionId, delegationId, responseId }),
    toolId,
    current,
  });
  issued.add(receipt);
  return receipt;
}

export const issuedStoredTarget = (receipt: StoredTargetRequest, owner: LiveDelegation) =>
  issued.has(receipt) && sameLiveDelegation(receipt.owner, owner);

/** A denied or uncertain write cannot replay its receipt. */
export const consumeStoredTarget = (receipt: StoredTargetRequest) => issued.delete(receipt);

/** Exactly the admitted terminal action: no read can feed it, and no other
 * action can borrow its receipt. */
export function matchesStoredTarget<TResult>(
  receipt: StoredTargetRequest,
  owner: LiveDelegation,
  workflow: MultiAgentWorkflowOptions<TResult>,
) {
  const [action, ...others] = workflow.actions ?? [];
  return (
    sameLiveDelegation(receipt.owner, owner) &&
    workflow.request === '' &&
    !workflow.tools.length &&
    !others.length &&
    action?.id === receipt.toolId &&
    action.completion === 'host_terminal'
  );
}
