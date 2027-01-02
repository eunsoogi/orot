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

/** Owners with a question on screen or a held approved save. Leaving or
 * locking the app changes nothing about them; only a real owner/model change
 * retires them, and `recheck` proves the owner again after return. */
const asking = new WeakSet<Owner>();
const holding = new WeakSet<Owner>();

/** Once a save starts, a device/owner transition cannot revive it. */
export function observeAnswerMemoryProviderOwner(
  owner: Owner,
  signal: AbortSignal,
) {
  let current = true;
  let ownerAlive = true;
  let unwatch: (() => void) | undefined;
  const dispose = () => {
    current = false;
    unwatch?.();
    unwatch = undefined;
    signal.removeEventListener('abort', dispose);
  };
  const ownerListeners = new Set<() => void>();
  unwatch = owner.watch(reason => {
    if (reason !== 'app-left') {
      ownerAlive = false;
      for (const listener of [...ownerListeners]) listener();
      dispose();
      return;
    }
    if (!asking.has(owner) && !holding.has(owner)) dispose();
  });
  if (current && !signal.aborted)
    signal.addEventListener('abort', dispose, { once: true });
  else dispose();
  const isCurrent = () => current && !signal.aborted && owner.current();
  const ownerOnly = () =>
    ownerAlive &&
    (owner.ownerOnly?.() ?? owner.sameOwner?.() ?? owner.current());
  async function recheck() {
    if (!isCurrent()) return false;
    try {
      return (await owner.recheck(signal)) && isCurrent();
    } catch {
      return false;
    }
  }
  async function recheckOwner(checkSignal: AbortSignal, afterWrite?: boolean) {
    if (!ownerOnly()) return false;
    try {
      const check = owner.recheckOwner ?? owner.recheck;
      return (await check(checkSignal, afterWrite)) && ownerOnly();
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
  function setHolding(active: boolean) {
    if (active) holding.add(owner);
    else holding.delete(owner);
  }
  function watchOwnerLost(listener: () => void) {
    if (!ownerAlive) {
      listener();
      return () => {};
    }
    ownerListeners.add(listener);
    return () => {
      ownerListeners.delete(listener);
    };
  }
  return {
    isCurrent,
    ownerOnly,
    recheck,
    async recheckBeforeConfirmation() {
      return ask(async () => {
        if (!current || signal.aborted) return false;
        if (owner.waitForConfirmation)
          return (await owner.waitForConfirmation(signal)) && isCurrent();
        return recheck();
      });
    },
    recheckOwner,
    ask,
    setHolding,
    watchOwnerLost,
    execution: owner.execution,
    dispose,
  };
}
