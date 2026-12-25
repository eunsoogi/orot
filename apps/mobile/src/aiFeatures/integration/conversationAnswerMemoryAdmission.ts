import type { RagConversationObserver } from '../../ragConversation/service';
import { watchEncounterOperation } from '../../encounterReview/encounterOperation';
import type { ArchivedConversationAnswerTarget } from '../../ragConversation/archivedConversationAnswerTarget';
import { observeAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';

type Owner = Parameters<typeof observeAnswerMemoryProviderOwner>[0];
const archiveOwners = new WeakMap<ArchivedConversationAnswerTarget, Owner>();

/** Only the native-protected preparation path may bind the existing visible
 * target to an exact authorized owner. No target data leaves this map. */
export function bindPreparedAnswerArchive(
  target: ArchivedConversationAnswerTarget,
  owner: Owner,
  current: () => boolean,
): ArchivedConversationAnswerTarget {
  const bound = { ...target, current };
  archiveOwners.set(bound, owner);
  return bound;
}

/** A live answer needs existing admitted ID evidence; an archived one needs
 * the owner that the preparation bound to it and a terminal receipt. */
export function answerMemorySelection(input: {
  observer?: RagConversationObserver;
  providerOwner?: Owner;
  terminalRunId?: string;
  admittedAnswerIds: ReadonlySet<string>;
}) {
  const { observer, providerOwner, terminalRunId, admittedAnswerIds } = input;
  const archived = observer?.archivedAnswerMemoryTarget;
  const target =
    archived === undefined ? observer?.retainedHistory?.at(-1) : archived;
  const eligible =
    target &&
    (archived
      ? terminalRunId &&
        providerOwner &&
        archiveOwners.get(archived) === providerOwner &&
        providerOwner.current() &&
        archived.current()
      : admittedAnswerIds.has(target.id));
  return { archived, target, providerOwner, eligible };
}

/** An archived selection is owned by its request and current target only.
 * Lock notifications and app phase take no part in the explicit save. */
export function conversationAnswerMemoryAdmission(
  owner: Owner | undefined,
  target: ArchivedConversationAnswerTarget | undefined,
  request: AbortSignal,
) {
  const provider = owner
    ? observeAnswerMemoryProviderOwner(owner, request)
    : undefined;
  const native = target
    ? watchEncounterOperation(request, target.current)
    : undefined;
  return {
    signal: native?.signal ?? request,
    isCurrent: () =>
      !request.aborted &&
      (!provider || provider.isCurrent()) &&
      (!target ||
        Boolean(native && !native.signal.aborted && target.current())),
    ask: (question: () => Promise<boolean>) =>
      provider ? provider.ask(question) : question(),
    async recheck() {
      return (
        (!provider || (await provider.recheck())) &&
        (!target || (await native?.confirm()) === true)
      );
    },
    dispose() {
      provider?.dispose();
      native?.dispose();
    },
  };
}
