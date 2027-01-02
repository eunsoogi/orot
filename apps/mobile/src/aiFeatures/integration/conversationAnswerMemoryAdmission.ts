import type { RagConversationObserver } from '../../ragConversation/service';
import { watchEncounterOperation } from '../../encounterReview/encounterOperation';
import type { ArchivedConversationAnswerTarget } from '../../ragConversation/archivedConversationAnswerTarget';
import type { AiFeatureLocalData } from './localData';
import { observeAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';

type Owner = Parameters<typeof observeAnswerMemoryProviderOwner>[0];
const archiveOwners = new WeakMap<ArchivedConversationAnswerTarget, Owner>();

/** Only the native-protected preparation path may bind the existing visible
 * target to an exact authorized owner. No target data leaves this map. */
export function bindPreparedAnswerArchive(
  target: ArchivedConversationAnswerTarget,
  owner: Owner,
  { isCurrent, ownerOnly }: Pick<AnswerMemoryGuard, 'isCurrent' | 'ownerOnly'>,
): ArchivedConversationAnswerTarget {
  const bound = { ...target, current: isCurrent, sameTarget: ownerOnly };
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

/** The stored answer when the person asked to keep it. Nobody confirms the text,
 * so one that changes while a model answers is not saved. */
export const answerWhenAsked = async (data: AiFeatureLocalData, id: string) => {
  try {
    const storage = await data.openConversationArtifactStorage?.();
    return await storage?.readAnswerText(id);
  } catch {
    return undefined;
  }
};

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
  const sameTarget = () => !target || (target.sameTarget ?? target.current)();
  return {
    signal: native?.signal ?? request,
    execution: provider?.execution,
    isCurrent: () =>
      !request.aborted &&
      (!provider || provider.isCurrent()) &&
      (!target ||
        Boolean(native && !native.signal.aborted && target.current())),
    ownerOnly: () => (!provider || provider.ownerOnly()) && sameTarget(),
    setHolding: (active: boolean) => provider?.setHolding(active),
    watchOwnerLost: (listener: () => void) =>
      provider ? provider.watchOwnerLost(listener) : () => {},
    async recheck() {
      return (
        (!provider || (await provider.recheck())) &&
        (!target || (await native?.confirm()) === true)
      );
    },
    async recheckOwner(checkSignal: AbortSignal, afterWrite?: boolean) {
      return (
        (!provider || (await provider.recheckOwner(checkSignal, afterWrite))) &&
        sameTarget()
      );
    },
    dispose() {
      provider?.dispose();
      native?.dispose();
    },
  };
}

export type AnswerMemoryGuard = ReturnType<
  typeof conversationAnswerMemoryAdmission
>;

export type PreparedAnswerSave = {
  signal: AbortSignal;
  setFence: (fence: () => boolean) => void;
  save: (
    op?: import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryTerminalOperation,
  ) => Promise<boolean>;
  saveTerminal: (
    op: import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryTerminalOperation,
  ) => Promise<
    | import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryBookmarkDisposition
    | undefined
  >;
  confirm: (
    op: import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryTerminalOperation,
  ) => Promise<
    | import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryBookmarkDisposition
    | undefined
  >;
  operation?: import('../../storage/conversationAnswerMemoryTerminalReceipt').AnswerMemoryTerminalOperation;
  guard: AnswerMemoryGuard;
};

export function finishAnswerSaveGuard(
  guard: AnswerMemoryGuard,
  session?: { finish(): void },
) {
  session?.finish();
  guard.setHolding(false);
  guard.dispose();
}

/** Shared owner/execution hooks for an approved answer save session. */
export function answerSaveSessionHooks(
  guard: AnswerMemoryGuard,
  observer?: RagConversationObserver,
) {
  return {
    execution: guard.execution,
    stopOnProtectionLoss: true,
    lease: observer?.onApprovedSave?.(),
    sameOwner: () =>
      // Without a held save, as in a Live call, a lock also ends the save.
      (guard.execution ? guard.ownerOnly() : guard.isCurrent()) &&
      observer?.liveSaveCurrent?.() !== false &&
      observer?.expectedConversationModel?.isCurrent?.() !== false,
    watchOwner: guard.watchOwnerLost,
    recheck: (checkSignal: AbortSignal, afterWrite?: boolean) =>
      guard.execution
        ? guard.recheckOwner(checkSignal, afterWrite)
        : guard.recheck(),
  };
}
