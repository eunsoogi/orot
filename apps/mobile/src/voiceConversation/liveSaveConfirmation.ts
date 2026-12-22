import { AppState } from 'react-native';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { RagConversationObserver } from '../ragConversation/conversationObserver';
import type { confirmHistorySave } from '../ragConversation/confirmHistorySave';

type BeforeLocalAction = NonNullable<
  MultiAgentWorkflowOptions['beforeLocalAction']
>;

/** The one on-screen approval boundary of every durable action on a call. It
 * accepts a single decision, for the exact text shown, while the call still
 * owns the operation. Leaving to the background expires only this write: the
 * call and the visible decision stay, but a later press cannot save. */
export function bindLiveSaveConfirmation(input: {
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly confirm: typeof confirmHistorySave;
  readonly protectedDataAvailable: () => Promise<boolean>;
}) {
  const { signal, confirm, protectedDataAvailable } = input;
  let expired = AppState.currentState === 'background';
  let decided = false;
  let approved = false;
  const visibility = subscribeToAppStateChanges(state => {
    if (state === 'background') expired = true;
  });
  const current = () =>
    !expired &&
    !signal.aborted &&
    input.current() &&
    AppState.currentState === 'active';
  const reprove = async () =>
    current() && (await protectedDataAvailable()) && current();
  return {
    current,
    reprove,
    dispose: () => visibility.remove(),
    async confirmHistorySave(text: string, approval: AbortSignal) {
      if (decided || approval.aborted || !current()) return false;
      decided = true;
      approved =
        (await reprove()) &&
        (await confirm(text, approval)) &&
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
