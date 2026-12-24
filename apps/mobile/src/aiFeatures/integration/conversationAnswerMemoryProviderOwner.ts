import type { RagConversationObserver } from '../../ragConversation/service';
import type { SelectedAiResolution } from './provider';

type Owner = NonNullable<RagConversationObserver['templateProposalOwner']>;

/** The app's proof that the selected account, model, foreground, protected
 * store and retained request are still current. Any selected model that can
 * call tools may propose a save, wherever it runs; the exact-text,
 * confirmation and storage checks decide. */
export function conversationSaveOwner(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  observer?: RagConversationObserver,
): Owner | undefined {
  const proof = observer?.templateProposalOwner;
  if (
    !selected.provider.capabilities.toolCalling ||
    (observer?.expectedVoiceSelection &&
      (observer.liveSaveCurrent?.() === false ||
        observer.expectedVoiceSelection.providerId !== selected.provider.id ||
        observer.expectedVoiceSelection.modelId !== selected.modelId)) ||
    (observer?.expectedConversationModel &&
      (observer.expectedConversationModel.providerId !== selected.provider.id ||
        observer.expectedConversationModel.modelId !== selected.modelId ||
        observer.expectedConversationModel.isCurrent?.() === false)) ||
    proof?.providerId !== selected.provider.id ||
    proof.modelId !== selected.modelId ||
    !proof.current()
  )
    return;
  return proof;
}

/** Owners with a question on screen. Leaving or locking the app changes nothing
 * about that question, and `recheck` proves the owner again after the answer. */
const asking = new WeakSet<Owner>();

/** Once a save starts, a device/owner transition cannot revive it. */
export function observeAnswerMemoryProviderOwner(
  owner: Owner,
  signal: AbortSignal,
) {
  let current = true;
  let unwatch: (() => void) | undefined;
  const dispose = () => {
    current = false;
    unwatch?.();
    unwatch = undefined;
    signal.removeEventListener('abort', dispose);
  };
  unwatch = owner.watch(reason => {
    if (reason !== 'app-left' || !asking.has(owner)) dispose();
  });
  if (current && !signal.aborted)
    signal.addEventListener('abort', dispose, { once: true });
  else dispose();
  const isCurrent = () => current && !signal.aborted && owner.current();
  async function recheck() {
    if (!isCurrent()) return false;
    try {
      return (await owner.recheck(signal)) && isCurrent();
    } catch {
      return false;
    }
  }
  async function ask(question: () => Promise<boolean>) {
    asking.add(owner);
    try {
      return await question();
    } finally {
      asking.delete(owner);
    }
  }
  return { isCurrent, recheck, ask, dispose };
}
