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
  photoSendConfirmation,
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
    'retention' | 'captureWarmExecution' | 'execution'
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
}) {
  const execution = input.options?.execution;
  const preparing = createConversationSendPreparations(input.update);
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
    let release!: () => void;
    const cancelled = new Promise<false>(resolve => {
      release = () => resolve(false);
    });
    controller.signal.addEventListener('abort', release, { once: true });
    let dispatched = false;
    let stopWatchingSelection = () => {};
    const reservationOwner = new AbortController();
    const closeReservation = () => reservationOwner.abort();
    controller.signal.addEventListener('abort', closeReservation, {
      once: true,
    });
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
      const report = needsReportConversationLease(sender);
      const prepare = (allowWarm: boolean) =>
        Promise.race([
          input.beforeSend?.(id, controller.signal, allowWarm, report) ??
            Promise.resolve(true),
          cancelled,
        ]);
      const hasPhoto = () =>
        prompt === undefined && input.photoDrafts.get(id).status !== 'empty';
      const allowWarm =
        !registerOwner &&
        (prompt === undefined || quickChoice) &&
        input.photoDrafts.get(id).status === 'empty' &&
        isWarmConversationSender(sender);
      const planned = allowWarm
        ? prepareWarmDispatchRoute(
            input,
            id,
            controller,
            reservationOwner.signal,
          )
        : undefined;
      const reservation = planned?.reservation;
      let early = planned?.early;
      if (planned?.stopWatching) stopWatchingSelection = planned.stopWatching;
      let ready = await prepare(allowWarm);
      if (!current()) return;
      // Another check of the model replaced the one of this Send.
      if (!ready) throw new Error(messageNotSent().error);
      if (early && (await early.started) !== 'short-lease-admitted') {
        if (execution?.currentPhase?.() !== 'active' || !current()) return;
        early = undefined;
      }
      let warm =
        typeof ready === 'object' && 'kind' in ready ? ready : undefined;
      if (warm && hasPhoto() && current()) {
        warm = undefined;
        closeReservation();
        ready = await prepare(false);
        if (typeof ready === 'object' && 'kind' in ready) return;
      }
      if (!ready || !current()) return;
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
      const bound = input.bindSender?.(prepared, warm) ?? prepared;
      if (!warm) closeReservation();
      const sending = input.requests.send(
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
        currentFileConversationDraft(sender),
      );
      preparing.clear(id, controller);
      await sending;
    } catch (error) {
      if (dispatched) throw error;
      if (
        current() &&
        (prompt !== undefined || input.find(id)?.draft === session.draft)
      )
        input.update(id, messageNotSent());
    } finally {
      stopWatchingSelection();
      closeReservation();
      controller.signal.removeEventListener('abort', closeReservation);
      controller.signal.removeEventListener('abort', release);
      preparing.clear(id, controller);
    }
  };
  return {
    cancelBeforeSend: preparing.cancel,
    disposeBeforeSend: preparing.dispose,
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
