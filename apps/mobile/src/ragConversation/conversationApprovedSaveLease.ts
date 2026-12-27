import type { ApprovedSaveLeaseHost } from './carryOutApprovedSave';
import type { ConversationLifetimeEntry } from './conversationLifetimeEntry';
import { renewConversationLifetimeLease } from './conversationLifetimeLeaseAdoption';

/** Binds one approved save to its request lifetime so the OS lease can be
 * released while waiting for return/unlock and renewed before writing. */
export function beginApprovedConversationSave(
  entry: ConversationLifetimeEntry | undefined,
  entries: Map<number, ConversationLifetimeEntry>,
  input: Parameters<typeof renewConversationLifetimeLease>[2],
): ApprovedSaveLeaseHost | undefined {
  const { execution } = input;
  if (!entry || !execution) return undefined;
  const current = () =>
    entries.get(entry.id) === entry &&
    !entry.status &&
    !entry.controller.signal.aborted;
  return {
    release() {
      entry.release?.();
      entry.release = undefined;
    },
    async renew() {
      if (!current()) return false;
      await renewConversationLifetimeLease(entry, entries, input);
      return current() && execution.currentPhase?.() === 'active';
    },
  };
}

/** Shared owner/execution adapter for any save backed by a templateProposalOwner.
 * An owner without an execution bridge, such as a Live voice call, keeps its own
 * checks around the save and gets no other ones here. */
export function templateOwnerSaveHooks(
  owner?: import('./conversationTemplateOwner').ConversationTemplateOwner,
) {
  if (!owner?.execution) return {};
  return {
    execution: owner.execution,
    watchOwner: (onLost: () => void) =>
      owner.watch(reason => {
        if (reason !== 'app-left') onLost();
      }),
    recheck: (checkSignal: AbortSignal, afterWrite?: boolean) =>
      (owner.recheckOwner ?? owner.recheck)(checkSignal, afterWrite),
  };
}
