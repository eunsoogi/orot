import type { ConversationDispatchPreflight } from './conversationSendPreflight';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import type {
  ConversationSender,
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';
import type { RagConversationOutcome } from './outcome';
import { joined, messageNotSent } from './unsentComposer';

/** At most one Send per conversation is being checked. Stop, a change of the
 * current conversation, or disposal ends it. */
export function createConversationSendPreparations(
  update: (id: number, change: Partial<ConversationSession>) => void,
) {
  const active = new Map<number, AbortController>();
  const idle = { preparingSend: false, preparingQuickChoice: undefined };
  const cancel = (id: number) => {
    const controller = active.get(id);
    if (!controller) return;
    active.delete(id);
    controller.abort();
    if (!active.has(id)) update(id, idle);
  };
  return {
    has: (id: number) => active.has(id),
    owns: (id: number, controller: AbortController) =>
      active.get(id) === controller,
    begin(id: number) {
      const controller = new AbortController();
      active.set(id, controller);
      return controller;
    },
    clear(id: number, controller: AbortController) {
      if (active.get(id) !== controller) return;
      active.delete(id);
      update(id, idle);
    },
    cancel,
    dispose() {
      for (const id of active.keys()) cancel(id);
    },
  };
}

/** Photos have their own transport. When the last check of the model or the
 * history failed, their Send repeats the check that a typed message makes. */
export function photoSendConfirmation(input: {
  preparations: ReturnType<typeof createConversationSendPreparations>;
  beforeSend?: ConversationDispatchPreflight;
  disposed: () => boolean;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  const { preparations, update } = input;
  const refuseSend = (id: number, reason?: string) => {
    if (!input.disposed() && input.find(id)) update(id, messageNotSent(reason));
  };
  return {
    refuseSend,
    async confirmPhotoSend(id: number): Promise<boolean> {
      const session = input.find(id);
      if (
        input.disposed() ||
        !session ||
        session.busy ||
        session.quarantined ||
        preparations.has(id)
      )
        return false;
      const controller = preparations.begin(id);
      const { signal } = controller;
      update(id, { preparingSend: true, error: '' });
      const stopped = new Promise<false>(resolve => {
        signal.addEventListener('abort', () => resolve(false), { once: true });
      });
      const ready = await Promise.race([
        input.beforeSend?.(id, signal).catch(() => false) ?? false,
        stopped,
      ]);
      // Stop needs no notice, and a change of conversation took it along.
      if (!ready && !signal.aborted && input.find(id)?.preparingSend)
        refuseSend(id);
      preparations.clear(id, controller);
      return Boolean(ready) && !signal.aborted;
    },
  };
}

/** Typed questions that are stored, but whose request has not left yet. */
export function unsentQuestions(input: {
  options?: Pick<ConversationSessionOptions, 'selectionUnchanged'>;
  beforeSend?: ConversationDispatchPreflight;
  current: (id: number) => boolean;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  const waiting = new Map<number, { question: string }>();
  /** The question is back in the composer. Say why, and keep what was typed
   * since then on a new line after it. */
  const returnUnsent = (id: number) => {
    const own = waiting.get(id);
    const session = input.find(id);
    waiting.delete(id);
    // An answer that is being saved without a model still belongs to it.
    if (!own || !session || session.busy) return false;
    const { draft } = session;
    const text =
      draft.trim() === own.question ? draft : joined(own.question, draft);
    input.update(id, {
      ...conversationSessionErrorState.editDraft(session, text),
      ...messageNotSent(),
    });
    return true;
  };
  return {
    returnUnsent,
    track(id: number, sender: ConversationSender) {
      const own = { question: input.find(id)?.draft.trim() ?? '' };
      const owns = () => waiting.get(id) === own;
      const left = () => {
        if (owns()) waiting.delete(id);
      };
      waiting.set(id, own);
      let handed = false;
      let checked = false;
      let refused = false;
      const changed = () => input.options?.selectionUnchanged?.() === false;
      // This finds a model that changed unseen, and moves on to its conversation.
      const check = async (signal = new AbortController().signal) => {
        checked = true;
        return Boolean(await input.beforeSend?.(id, signal).catch(() => false));
      };
      const tracked: ConversationSender = (
        question,
        history,
        signal,
        ports,
      ) => {
        handed = true;
        return sender(question, history, signal, {
          ...ports,
          beforeModelRequest() {
            if (owns() && changed()) return false;
            left();
            return true;
          },
          onProviderExecution(execution) {
            left();
            return ports?.onProviderExecution?.(execution);
          },
        });
      };
      return {
        sender: tracked,
        /** Checks the model again when the Send ends without a request. */
        checked:
          (bound: ConversationSender): ConversationSender =>
          async (...args) => {
            const outcome = await bound(...args);
            const signal = args[2];
            const ended = endedUnsent(outcome) && !signal?.aborted;
            // The person may have opened another conversation; do not leave it.
            if (!ended || !owns() || !input.current(id)) return outcome;
            // Other failures have a text of their own, such as a missing consent.
            const unsent = !handed || refusedSelection(outcome);
            if (!unsent && !changed()) return outcome;
            const ready = await check(signal);
            refused = !signal?.aborted && (unsent || !ready);
            return outcome;
          },
        settle() {
          if (!owns()) return;
          // A stopped Send has no error, and needs no notice.
          const failed = refused || (!handed && input.find(id)?.error);
          if (!failed || !input.current(id)) left();
          else if (returnUnsent(id) && !checked) check().catch(() => {});
        },
      };
    },
  };
}

const endedUnsent = ({ status }: RagConversationOutcome) =>
  status === 'failure' || status === 'unavailable';

const refusedSelection = (outcome: RagConversationOutcome) =>
  outcome.status === 'failure' &&
  (outcome.kind === 'provider_configuration' || outcome.kind === 'cancelled');
