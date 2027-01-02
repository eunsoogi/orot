import {
  runImageAnalysisWorkflow,
  type EvidenceReference,
} from '@orot/agent-runtime';
import {
  captureDirectPhotoGroup,
  type ImageInputFailure,
} from '@orot/model-runtime';
import { conversationPhotoDelivery } from './conversationModelPhotoInput';
import { photoContextRefusal, sendPhotosThroughModel } from './photoModelSend';
import {
  mediaToolAnswer,
  runOfferedMediaTools,
} from './conversationMediaTurnDispatch';
import type { ConversationMediaTools } from './conversationMediaToolSource';
import type { SelectedAiResolution } from './provider';

type PhotoSelection = Extract<SelectedAiResolution, { status: 'ready' }>;
export type ConversationPhotoImageDecision = Readonly<{
  providerName: string;
  modelName: string;
  recipient: string;
  includesPrompt: boolean;
  transfer: 'image';
}>;
type Outcome =
  | {
      status: 'answer';
      text: string;
      /** Sources a tool returned; absent for a turn without tool results. */
      citations?: readonly EvidenceReference[];
      readonly mediaSources?: import('./conversationMediaToolSource').MediaSources;
      readonly mediaConsentCurrent?: () => boolean;
    }
  | { status: 'refused'; reason?: 'provider' }
  | {
      status:
        | 'unsupported'
        | 'invalid'
        | 'cancelled'
        | 'context_limit'
        | 'unavailable';
    };

/** Snapshot the ordered photo group and its owner before review. The graph is transient;
 * the composer alone decides whether to retain a completed, still-current reply. */
export function createConversationPhotoImageSend(input: {
  readonly selected: PhotoSelection;
  readonly jpegBase64?: string;
  readonly jpegBase64s?: readonly string[];
  readonly prompt: string;
  readonly signal: AbortSignal;
  /** Must combine attachment generation, ownership, live credential and exact selection. */
  readonly isCurrent: () => boolean;
  /** Optional exact locally-owned handoff, sampled immediately before native start. */
  readonly beforeNativeStart?: () => boolean;
  /** Subscribe to attachment, selection and credential invalidations while native work is active. */
  readonly subscribeInvalidation: (listener: () => void) => () => void;
  readonly confirm: (
    decision: ConversationPhotoImageDecision,
    signal: AbortSignal,
  ) => Promise<boolean>;
  /** The typed turn's tools for this exact selection. Used only when the
   * selected photo port can continue a turn without sending the photos again. */
  readonly tools?: (
    signal: AbortSignal,
    toolTurns: boolean,
  ) => Promise<ConversationMediaTools | null>;
}): () => Promise<Outcome> {
  const {
    selected,
    signal: ownerSignal,
    isCurrent,
    beforeNativeStart,
    confirm,
    subscribeInvalidation,
  } = input;
  let photo =
    input.jpegBase64 !== undefined && input.jpegBase64s !== undefined
      ? undefined
      : captureDirectPhotoGroup(input.jpegBase64s ?? [input.jpegBase64]);
  const prompt = input.prompt.trim();
  const { provider, recipient } = selected;
  const route = conversationPhotoDelivery(selected);
  const decision = Object.freeze({
    providerName: provider.displayName,
    modelName: selected.option.displayName,
    recipient,
    includesPrompt: Boolean(prompt),
    transfer: 'image' as const,
  });
  let consumed = false;

  return async () => {
    if (consumed) return { status: 'cancelled' };
    consumed = true;
    const group = photo;
    photo = undefined;
    const controller = new AbortController();
    const signal = controller.signal;
    const stop = () => controller.abort();
    const current = () => {
      try {
        return (
          !signal.aborted &&
          !ownerSignal.aborted &&
          isCurrent() &&
          (route.status !== 'supported' || route.current())
        );
      } catch {
        return false;
      }
    };
    let unsubscribe: (() => void) | undefined;
    ownerSignal.addEventListener('abort', stop, { once: true });
    try {
      if (!current()) return { status: 'cancelled' };
      if (route.status !== 'supported') return route;
      unsubscribe = subscribeInvalidation(stop);
      if (!current()) return { status: 'cancelled' };
      const result = await runImageAnalysisWorkflow<Outcome>({
        prepare: async () => (group && prompt.length <= 4000 ? group : null),
        unprepared: { status: 'invalid' },
        async admit() {
          if (!current()) return { status: 'cancelled' };
          let cancel!: () => void;
          const cancelled = new Promise<false>(resolve => {
            cancel = () => resolve(false);
            signal.addEventListener('abort', cancel, { once: true });
            if (signal.aborted) cancel();
          });
          try {
            const approved = await Promise.race([
              cancelled,
              Promise.resolve().then(
                () => current() && confirm(decision, signal),
              ),
            ]);
            if (!current()) return { status: 'cancelled' };
            return approved ? null : { status: 'refused' };
          } finally {
            signal.removeEventListener('abort', cancel);
          }
        },
        async analyze(jpegBase64s) {
          const turns = route.port.toolTurns;
          // A port without tool turns counts as a model that cannot call
          // tools, so its offer is empty and the request stays the plain one.
          const media = input.tools
            ? await input.tools(signal, Boolean(turns))
            : null;
          if (!current()) return { status: 'cancelled' };
          // The photos travel once, in `start`; later rounds carry only tool
          // results. Without tool turns the request stays the plain one.
          let contextLimited = false;
          const onFailure = (error: ImageInputFailure) => {
            if (current() && photoContextRefusal(error)) contextLimited = true;
          };
          const toolTurn = runOfferedMediaTools(turns, media, {
            text: prompt,
            jpegBase64s,
            signal,
            isCurrent: current,
            beforeNativeStart,
            onFailure,
          });
          if (toolTurn) {
            const reply = await toolTurn;
            if (reply.status === 'unavailable' && current() && contextLimited)
              return { status: 'context_limit' };
            return reply.status === 'answer' ? mediaToolAnswer(reply) : reply;
          }
          // Only the adapter knows the synchronous point after credential lookup
          // at which the scene owner can safely hand off the outgoing row.
          // The plain request carries the offer, which is empty here.
          const plain = {
            prompt,
            jpegBase64s,
            signal,
            isCurrent: current,
            tools: media?.tools ?? [],
          };
          const reply = await sendPhotosThroughModel(
            route.port,
            plain,
            beforeNativeStart,
          );
          if (reply.status === 'text')
            return { status: 'answer', text: reply.text };
          if (reply.status === 'cancelled') return reply;
          if (reply.providerErrorCode === 'context_limit')
            return { status: 'context_limit' };
          return reply.reason === 'refused'
            ? { status: 'refused', reason: 'provider' }
            : { status: 'unavailable' };
        },
      });
      // An answer that arrived stays, also when the grant ended meanwhile.
      return current() || (result.status === 'answer' && !ownerSignal.aborted)
        ? result
        : { status: 'cancelled' };
    } catch {
      return { status: current() ? 'unavailable' : 'cancelled' };
    } finally {
      ownerSignal.removeEventListener('abort', stop);
      try {
        unsubscribe?.();
      } catch {
        /* No disposal error changes a terminal result. */
      }
    }
  };
}
