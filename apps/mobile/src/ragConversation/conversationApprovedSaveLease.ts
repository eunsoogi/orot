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
  entry.holdingApprovedSave = true;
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
    markCommitted() {
      entry.saveCommitted = true;
    },
    finish() {
      entry.holdingApprovedSave = false;
    },
  };
}

/** Shared owner/execution adapter for any save backed by a templateProposalOwner. */
export function templateOwnerSaveHooks(
  owner?: import('./conversationTemplateOwner').ConversationTemplateOwner,
) {
  if (!owner) return {};
  return {
    execution: owner.execution,
    watchOwner: (onLost: () => void) =>
      owner.watch(reason => {
        if (reason !== 'app-left') onLost();
      }),
    recheck: (checkSignal: AbortSignal) =>
      (owner.recheckOwner ?? owner.recheck)(checkSignal),
  };
}
