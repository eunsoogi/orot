import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';
import type { createConversationTurnRetention } from './conversationTurnRetention';

type Turn = ReturnType<typeof createConversationTurnRetention>;
const suppressedRestore = new WeakSet<PendingTurn>();
export const suppressAutomaticComposerRestore = (request: PendingTurn) =>
  suppressedRestore.has(request);
export type ReturnedInputModel = {
  readonly providerId: string;
  readonly modelId: string;
};
const sameModel = (a: ReturnedInputModel, b: ReturnedInputModel) =>
  a.providerId === b.providerId && a.modelId === b.modelId;

/** This exact before-provider disposition belongs to one optimistic request and its retained checkpoint. */
export function createReturnedInput() {
  let mark: (() => boolean) | undefined;
  let settle: (() => Promise<boolean>) | undefined;
  let finished = false;
  let original: PendingTurn | undefined;
  let turn: Turn | undefined;
  let prepared = false;
  let accepted: ReturnedInputModel | undefined;
  let ambiguous = false;
  let rejected = false;
  let suppressAccepted: ((target: ReturnedInputModel) => void) | undefined;
  return {
    bind(
      request: PendingTurn,
      current: () => boolean,
      cleanup: () => void,
      aborted: () => boolean,
    ) {
      original = request;
      suppressAccepted = target => {
        if (
          !prepared &&
          accepted &&
          !ambiguous &&
          current() &&
          !request.committed &&
          !sameModel(accepted, target)
        )
          suppressedRestore.add(request);
      };
      mark = () => {
        if (prepared) return true;
        if (
          (!current() && (!finished || aborted())) ||
          request.saving ||
          request.committed ||
          turn?.hasPending()
        )
          return false;
        prepared = true;
        suppressedRestore.add(request);
        turn?.markReturnedTypedRequest();
        return true;
      };
      settle = async () => {
        if (
          !prepared ||
          (current() && !finished) ||
          request.committed ||
          request.saving ||
          turn?.hasPending()
        )
          return false;
        const erased = !turn || (await turn.retireReturnedTypedRequest());
        if (erased) cleanup();
        return erased;
      };
    },
    attach(retained: Turn | undefined) {
      turn = retained;
      if (prepared) turn?.markReturnedTypedRequest();
    },
    accept(model?: ReturnedInputModel) {
      rejected = true;
      if (!model?.providerId || !model.modelId || prepared || ambiguous) return;
      if (accepted && !sameModel(accepted, model)) {
        ambiguous = true;
        accepted = undefined;
      } else
        accepted = { providerId: model.providerId, modelId: model.modelId };
    },
    suppressAccepted(target: ReturnedInputModel | undefined) {
      if (target?.providerId && target.modelId) suppressAccepted?.(target);
    },
    mark() {
      return !rejected && (mark?.() ?? false);
    },
    prepared: () => prepared,
    finish() {
      finished = true;
    },
    async retire() {
      return original ? (await settle?.()) === true : false;
    },
  };
}
export type ReturnedInput = ReturnType<typeof createReturnedInput>;

/** A request that was cancelled although nobody stopped it, so its question stays in the
 * conversation. An aborted request never comes here, and a claimed question has already returned. */
export const endedOnItsOwn = (
  failure: 'unavailable' | { readonly kind: string },
  input: ReturnedInput | undefined,
) =>
  failure !== 'unavailable' &&
  failure.kind === 'cancelled' &&
  !input?.prepared();

export function bindReturnedInput(
  input: ReturnedInput | undefined,
  request: PendingTurn,
  current: () => boolean,
  controller: AbortController,
  find: () => ConversationSession,
  update: (change: Partial<ConversationSession>) => void,
) {
  input?.bind(
    request,
    current,
    () => {
      const owner = find();
      if (owner)
        update({
          messages: owner.messages.filter(
            message =>
              message.id !== request.userMessageId &&
              message.id !== request.liveFinalResponseId,
          ),
        });
    },
    () => controller.signal.aborted,
  );
}

/** Unresolved retirement follows the actual composer transfer, not equal-looking text. */
export function createReturnedInputSettlements() {
  const pending = new Map<number, Set<ReturnedInput>>();
  // Clearing a composer ends that draft's retry gate, not the exact old
  // unsent request's outstanding retirement on this same live service.
  const detached = new Set<ReturnedInput>();
  const attempts = new Map<ReturnedInput, Promise<boolean>>();
  let epoch = 0;
  const retire = (debt: ReturnedInput) => {
    const existing = attempts.get(debt);
    if (existing) return existing;
    const expected = epoch;
    const operation = debt
      .retire()
      .then(
        retired => {
          if (expected !== epoch) return false;
          if (retired) {
            detached.delete(debt);
            for (const debts of pending.values()) debts.delete(debt);
          }
          return retired;
        },
        () => false,
      )
      .finally(() => {
        if (attempts.get(debt) === operation) attempts.delete(debt);
      });
    attempts.set(debt, operation);
    return operation;
  };
  return {
    add(id: number, debt: ReturnedInput) {
      const debts = pending.get(id) ?? new Set();
      debts.add(debt);
      pending.set(id, debts);
      // Try immediately, even when the user never presses Send again.
      retire(debt).catch(() => {});
    },
    carry(from: ConversationSession, to: ConversationSession) {
      const debts = pending.get(from.id);
      if (!debts) return;
      const next = pending.get(to.id) ?? new Set();
      for (const debt of debts) next.add(debt);
      pending.delete(from.id);
      pending.set(to.id, next);
    },
    clear(id: number) {
      for (const debt of pending.get(id) ?? []) detached.add(debt);
      pending.delete(id);
    },
    dispose() {
      epoch++;
      pending.clear();
      detached.clear();
      attempts.clear();
    },
    confirm(id: number) {
      // A later eligible Send may retry detached cleanup using the same exact
      // protected receipt, but must not wait on it or deny unrelated new text.
      for (const debt of detached) retire(debt).catch(() => {});
      const debts = pending.get(id);
      if (!debts?.size) return true;
      const expected = epoch;
      return (async () => {
        for (const debt of debts) {
          if (expected !== epoch || !(await retire(debt))) return false;
        }
        if (expected !== epoch) return false;
        if (pending.get(id) === debts && !debts.size) pending.delete(id);
        return true;
      })();
    },
  };
}
