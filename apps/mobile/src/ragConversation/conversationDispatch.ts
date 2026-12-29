import type { createReturnedInputSettlements } from './conversationReturnedInput';
import { currentFileConversationDraft } from './currentFileConversationTurn';
import type { TurnPrompt } from './conversationRequestStart';
import type { WarmConversationPreparation } from './conversationWarmAdmission';
import {
  bindWarmDispatchReservation,
  prepareWarmDispatchRoute,
} from './conversationWarmDispatchReservation';
import { isWarmConversationSender } from './warmConversationSender';
import {
  carryReportConversationLease,
  needsReportConversationLease,
} from './reportConversationSender';
import { appendPlainHistoryToSender } from './plainConversationSendContext';
import type { ConversationDispatchPreflight } from './conversationSendPreflight';
import { markConversationInput } from '../providers/conversationInputDiagnostic';
import { reserveQuickChoice } from './conversationQuickChoicePreview';
import {
  createConversationSendPreparations,
  ownDispatchCancellation,
  photoSendConfirmation,
  unsentQuestions,
} from './conversationSendPreparations';
import { messageNotSent } from './unsentComposer';
import { startOwnedConversationRequest } from './conversationOwnedRequest';
import type { createConversationSessionRequests } from './conversationSessionRequests';
import type { createConversationPhotoImport } from './conversationPhotoImport';
import type {
  ConversationSession,
  ConversationSender,
  ConversationSessionOptions,
} from './conversationSessionTypes';
export function conversationDispatch(input: {
  requests: ReturnType<typeof createConversationSessionRequests>;
  photoDrafts: ReturnType<typeof createConversationPhotoImport>;
  retention?: ConversationSessionOptions['retention'];
  options?: Pick<
    ConversationSessionOptions,
    'retention' | 'captureWarmExecution' | 'execution' | 'selectionUnchanged'
  >;
  disposed: () => boolean;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
  current: (id: number) => boolean;
  selection?: {
    epoch: { selection: number };
    subscribe: (listener: () => void) => () => void;
  };
  bindSender?: (
    sender: ConversationSender,
    warm?: WarmConversationPreparation,
  ) => ConversationSender;
  beforeSend?: ConversationDispatchPreflight;
  settlements?: ReturnType<typeof createReturnedInputSettlements>;
}) {
  const execution = input.options?.execution;
  const preparing = createConversationSendPreparations(input.update);
  const unsent = unsentQuestions(input);
  const send = async (
    id: number,
    sender: ConversationSender,
    prompt?: TurnPrompt,
    registerOwner?: (cancel: () => boolean) => void,
    quickChoice = false,
    visitRetryOf?: number,
  ) => {
    const session = input.find(id);
    if (
      input.disposed() ||
      !session ||
      session.busy ||
      session.quarantined ||
      preparing.has(id)
    )
      return;
    if (!input.beforeSend) {
      await input.requests.send(
        id,
        input.bindSender?.(sender) ?? sender,
        prompt,
        prompt === undefined && input.photoDrafts.get(id).status !== 'empty',
        registerOwner,
        visitRetryOf,
        currentFileConversationDraft(sender),
      );
      return;
    }
    const controller = preparing.begin(id);
    const current = () =>
      !input.disposed() &&
      input.current(id) &&
      Boolean(input.find(id)) &&
      preparing.owns(id, controller) &&
      !controller.signal.aborted;
    registerOwner?.(() => {
      if (!preparing.owns(id, controller)) return false;
      preparing.cancel(id);
      return true;
    });
    const { cancelled, reservationOwner, closeReservation, finish } =
      ownDispatchCancellation(controller);
    let dispatched = false;
    let stopWatchingSelection = () => {};
    try {
      input.update(id, {
        preparingSend: true,
        error: '',
        preparingQuickChoice:
          quickChoice && typeof prompt === 'string' && current()
            ? reserveQuickChoice(prompt, input.requests.reserveUserMessageId)
            : undefined,
      });
      markConversationInput('conversation_send_preparing');
      if (!current()) return;
      const hasPhoto = () =>
        prompt === undefined && input.photoDrafts.get(id).status !== 'empty';
      const textAlone = () =>
        prompt === undefined &&
        !hasPhoto() &&
        !currentFileConversationDraft(sender);
      const refused = () => new Error(messageNotSent().error);
      const retry = unsent.confirm(id, textAlone(), cancelled);
      if (retry !== true && !(await retry)) throw refused();
      if (!current()) return;
      const report = needsReportConversationLease(sender);
      const prepare = (allowWarm: boolean) =>
        Promise.race([
          input.beforeSend?.(id, controller.signal, allowWarm, report) ??
            Promise.resolve(true),
          cancelled,
        ]);
      const allowWarm =
        !registerOwner &&
        (prompt === undefined || quickChoice) &&
        input.photoDrafts.get(id).status === 'empty' &&
        isWarmConversationSender(sender);
      const planned = allowWarm
        ? prepareWarmDispatchRoute(input, id, controller, reservationOwner)
        : undefined;
      const reservation = planned?.reservation;
      let early = planned?.early;
      if (planned?.stopWatching) stopWatchingSelection = planned.stopWatching;
      let ready = await prepare(allowWarm);
      if (!current()) return;
      // Another check of the model replaced the one of this Send.
      if (!ready) throw refused();
      if (early && (await early.started) !== 'short-lease-admitted') {
        if (execution?.currentPhase?.() !== 'active') throw refused();
        early = undefined;
      }
      let warm =
        typeof ready === 'object' && 'kind' in ready ? ready : undefined;
      const closed = reservation && reservationOwner.signal.aborted;
      if (warm && (hasPhoto() || closed) && current()) {
        warm = undefined;
        closeReservation();
        ready = await prepare(false);
      }
      if (!current()) return;
      if (!ready || (!warm && typeof ready === 'object' && 'kind' in ready))
        throw refused();
      dispatched = true;
      const plan =
        typeof ready === 'object' && !('kind' in ready) ? ready : undefined;
      const prepared = plan
        ? appendPlainHistoryToSender(sender, {
            ...plan,
            current: () =>
              !input.disposed() && input.current(id) && plan.current(),
          })
        : sender;
      const file = currentFileConversationDraft(sender);
      const handOver = textAlone() ? unsent.track(id, prepared) : null;
      const base = handOver?.sender ?? prepared;
      const checked = input.bindSender?.(base, warm) ?? base;
      const bound = handOver?.checked(checked) ?? checked;
      if (!warm) closeReservation();
      const args = [
        id,
        warm && reservation
          ? bindWarmDispatchReservation(
              bound,
              reservation,
              closeReservation,
              early,
            )
          : bound,
        prompt,
        hasPhoto(),
        registerOwner,
        visitRetryOf,
        file,
      ] as const;
      const sending = handOver
        ? input.requests.send(...args, handOver.transfer)
        : input.requests.send(...args);
      preparing.clear(id, controller);
      await sending.finally(() => handOver?.settle());
    } catch (error) {
      if (dispatched) throw error;
      if (current()) input.update(id, messageNotSent());
    } finally {
      stopWatchingSelection();
      finish();
      preparing.clear(id, controller);
    }
  };
  return {
    returnUnsent: unsent.returnUnsent,
    prepareReturnUnsent: unsent.prepareReturn,
    cancelBeforeSend: preparing.cancel,
    disposeBeforeSend() {
      preparing.dispose();
      input.settlements?.dispose();
    },
    ...photoSendConfirmation({ ...input, preparations: preparing }),
    send: (id: number, sender: ConversationSender) => send(id, sender),
    sendPrompt: (
      id: number,
      prompt: string,
      sender: ConversationSender,
      visitRetryOf?: number,
    ) => send(id, sender, prompt, undefined, false, visitRetryOf),
    sendQuickPrompt: (id: number, prompt: string, sender: ConversationSender) =>
      send(id, sender, prompt, undefined, true),
    sendOwnedPrompt: (
      id: number,
      prompt: TurnPrompt,
      sender: ConversationSender,
    ) =>
      startOwnedConversationRequest({
        retention: input.disposed()
          ? undefined
          : (input.options?.retention ?? input.retention),
        sender,
        start: (ownedSender, registerOwner) =>
          send(
            id,
            carryReportConversationLease(sender, ownedSender),
            prompt,
            registerOwner,
          ),
      }),
  };
}
