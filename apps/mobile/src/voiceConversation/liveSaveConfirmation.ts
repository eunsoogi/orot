import { AppState } from 'react-native';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { RagConversationObserver } from '../ragConversation/conversationObserver';
import type { confirmHistorySave } from '../ragConversation/confirmHistorySave';
import type { LiveConversation } from './liveGeneratedTargets';

type BeforeLocalAction = NonNullable<
  MultiAgentWorkflowOptions['beforeLocalAction']
>;

/** The one on-screen approval boundary of every durable action on a call. It
 * accepts a single decision, for the exact text shown, while the call still
 * owns the operation. While the question is on screen an app switch decides
 * nothing: a press after the return proves the target again and saves once.
 * Leaving at any other moment expires this write, so a decision already made
 * or a question not yet asked never continues behind the app. */
export function bindLiveSaveConfirmation(input: {
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly confirm: typeof confirmHistorySave;
  readonly protectedDataAvailable: () => Promise<boolean>;
  /** The saved lease of the conversation. The one held when the save was asked
   * for must still be the one held when it is written. */
  readonly lease?: () =>
    { readonly id: string; readonly version: number } | null | undefined;
}) {
  const { signal, confirm, protectedDataAvailable } = input;
  let expired = AppState.currentState === 'background';
  let asking = false;
  let decided = false;
  let approved = false;
  const visibility = subscribeToAppStateChanges(state => {
    if (state === 'background' && !asking) expired = true;
  });
  const asked = input.lease?.();
  const sameLease = () => {
    // A conversation without a saved session gets its first one from this save.
    if (!asked) return true;
    const now = input.lease?.();
    return now?.id === asked.id && now.version === asked.version;
  };
  const current = () =>
    !expired &&
    !signal.aborted &&
    input.current() &&
    sameLease() &&
    AppState.currentState === 'active';
  const reprove = async () =>
    current() && (await protectedDataAvailable()) && current();
  const ask = async (text: string, approval: AbortSignal) => {
    asking = true;
    try {
      return await confirm(text, approval);
    } finally {
      asking = false;
    }
  };
  return {
    current,
    reprove,
    dispose: () => visibility.remove(),
    async confirmHistorySave(text: string, approval: AbortSignal) {
      if (decided || approval.aborted || !current()) return false;
      decided = true;
      approved =
        (await reprove()) &&
        (await ask(text, approval)) &&
        !approval.aborted &&
        (await reprove());
      return approved;
    },
    /** A Settings permission to keep without asking replaces only the question.
     * The same foreground, protection and call checks still apply. */
    async admitStanding(permitted: () => Promise<boolean>) {
      if (decided || !(await reprove()) || !(await permitted())) return false;
      decided = true;
      approved = await reprove();
      return approved;
    },
    /** The shared sidecar only stages a nomination. Every durable action must
     * also have consumed this call's explicit, still-current choice. */
    guard:
      (before?: BeforeLocalAction): BeforeLocalAction =>
      async (state, actionSignal) => {
        if (!approved || actionSignal.aborted || !(await reprove()))
          throw new Error('Live confirmation expired.');
        await before?.(state, actionSignal);
        if (!(await reprove())) throw new Error('Live owner retired.');
      },
  };
}

/** The boundary of a save whose text belongs to the conversation of the call:
 * the user's own words or the answer just heard. The conversation must stay the
 * active one under the same saved lease from the question to the write. */
export function bindConversationSaveConfirmation(input: {
  readonly graph: Readonly<{
    signal: AbortSignal;
    current: () => boolean;
    utterance: Readonly<{ current: () => boolean }>;
  }>;
  readonly conversation: LiveConversation;
  readonly confirm: typeof confirmHistorySave;
  readonly protectedDataAvailable: () => Promise<boolean>;
}) {
  const { graph, conversation, confirm, protectedDataAvailable } = input;
  const { store, sessionId } = conversation;
  return bindLiveSaveConfirmation({
    signal: graph.signal,
    current: () =>
      graph.current() &&
      graph.utterance.current() &&
      store.treatment.isActive(sessionId) === true,
    confirm,
    protectedDataAvailable,
    lease: () => store.treatment.lease(sessionId),
  });
}

/** The same boundary for a turn spoken to the selected text model. Each
 * question gets its own decision, because a turn may ask about more than one
 * save. Without the foreground the save is declined and nothing is asked. */
export function confirmSpokenSave(
  confirm: RagConversationObserver['confirmHistorySave'],
  current: () => boolean,
): RagConversationObserver['confirmHistorySave'] {
  if (!confirm) return undefined;
  return async (text, signal) => {
    const decision = bindLiveSaveConfirmation({
      signal,
      current,
      confirm,
      protectedDataAvailable: async () =>
        (await conversationExecutionNative()?.protectedDataAvailable()) ===
        true,
    });
    try {
      return await decision.confirmHistorySave(text, signal);
    } finally {
      decision.dispose();
    }
  };
}
