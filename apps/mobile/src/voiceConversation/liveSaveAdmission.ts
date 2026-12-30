import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { LiveConversation } from './liveGeneratedTargets';

type BeforeLocalAction = NonNullable<
  MultiAgentWorkflowOptions['beforeLocalAction']
>;

/** The one boundary of every durable action on a call. Nothing is asked: a write
 * happens while the call still owns the operation, the device can read protected
 * data and the conversation still has the saved lease it had when the save
 * started. The call itself decides whether it may go on behind another app. */
export function admitLiveSave(input: {
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly lease?: () =>
    { readonly id: string; readonly version: number } | null | undefined;
}) {
  const { signal, protectedDataAvailable } = input;
  const started = input.lease?.();
  const sameLease = () => {
    // A conversation without a saved session gets its first one from this save.
    if (!started) return true;
    const now = input.lease?.();
    return now?.id === started.id && now.version === started.version;
  };
  const current = () => !signal.aborted && input.current() && sameLease();
  const reprove = async () =>
    current() && (await protectedDataAvailable()) && current();
  return {
    current,
    reprove,
    /** Proves the owner again right before the write of an action. */
    guard:
      (before?: BeforeLocalAction): BeforeLocalAction =>
      async (state, actionSignal) => {
        if (actionSignal.aborted || !(await reprove()))
          throw new Error('Live owner retired.');
        await before?.(state, actionSignal);
        if (!(await reprove())) throw new Error('Live owner retired.');
      },
  };
}

/** The boundary of a save whose text belongs to the conversation of the call:
 * the user's own words or the answer just heard. The conversation must stay the
 * active one under the same saved lease. */
export function admitConversationSave(input: {
  readonly graph: Readonly<{
    signal: AbortSignal;
    current: () => boolean;
    utterance: Readonly<{ current: () => boolean }>;
  }>;
  readonly conversation: LiveConversation;
  readonly protectedDataAvailable: () => Promise<boolean>;
}) {
  const { graph, conversation, protectedDataAvailable } = input;
  const { store, sessionId } = conversation;
  return admitLiveSave({
    signal: graph.signal,
    current: () =>
      graph.current() &&
      graph.utterance.current() &&
      store.treatment.isActive(sessionId) === true,
    protectedDataAvailable,
    lease: () => store.treatment.lease(sessionId),
  });
}

/** The status lines of a call belong to its end marker, which stays in the text
 * of the conversation and has this ID. */
export const callRequestId = (callId: string) => `voice-end:${callId}`;
