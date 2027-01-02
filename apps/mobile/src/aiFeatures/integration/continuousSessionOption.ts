import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';
import { selectedChatGPTAccountId } from './savedChatGPTModelLabel';
import { warmNativeChatGPTSelection } from './warmNativeChatGPTSelection';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';
import type { ConversationSessionOptionInput } from './conversationSessionOptionInput';
import type { requireSelectedAi } from './provider';
import { selectedApiKeyCurrent } from '../../providers/selection/conversationNativeSelectionWitness';
import type { createConversationSessionStorage } from './conversationSessionStorage';
import { createConversationDurableIdentity } from '../../ragConversation/conversationDurableIdentity';

/** Reuse the validated saved selection, not a label, refresh counter, credential or health payload. */
export function continuousSessionOption(
  selectedAi:
    | ((signal: AbortSignal) => Promise<ReturnType<typeof requireSelectedAi>>)
    | undefined,
  openStorage: ReturnType<typeof createConversationSessionStorage>,
  captureSelectionWitness?: ConversationSessionOptionInput['captureSelectionWitness'],
  reportSelected?: ConversationSessionOptionInput['selectRetainedSession'],
): Pick<
  ConversationSessionOptions,
  | 'continuousSession'
  | 'continuousReportSession'
  | 'prepareWarmSend'
  | 'captureWarmExecution'
  | 'prepareSavedHistoryRetry'
  | 'captureTemplateSelection'
  | 'captureSentSaveSelection'
  | 'selectionUnchanged'
> {
  if (!selectedAi) return {};
  let previous:
    | Awaited<
        ReturnType<NonNullable<ConversationSessionOptions['continuousSession']>>
      >
    | undefined;
  let templateSelection: (() => boolean) | null = null;
  let sentSaveSelection: (() => boolean) | undefined;
  let sentSaveModel: { providerId: string; modelId: string } | undefined;
  const loadSession = async (
    signal: AbortSignal,
    select: NonNullable<typeof selectedAi>,
    report = false,
  ) => {
    previous = undefined;
    // Keep the prior templateSelection witness until the next lookup finishes
    // so selectionUnchanged() still reports a saved-model change while a
    // lookup is running or after it fails. captureTemplateSelection stays
    // guarded by `previous = undefined`.
    const witness = captureSelectionWitness?.();
    const selected = await select(signal);
    const metadata = report ? apiOptionOwner(selected.option) : undefined;
    const check = () => {
      if (signal.aborted || metadata?.isCurrent() === false)
        throw new Error('Conversation selection cancelled.');
    };
    check();
    const model = {
      providerId: selected.provider.id,
      modelId: selected.modelId,
    };
    const storage = await openStorage();
    check();
    const lease = await storage.continuousSession(
      { providerId: selected.provider.id, modelId: selected.modelId },
      createConversationDurableIdentity(),
      new Date().toISOString(),
      signal,
    );
    check();
    const current = witness?.(model.providerId);
    // A foreground template can prove a strict native selection without
    // admitting that provider to warm sends, restoration, or saved retries.
    const template = witness?.(model.providerId, 'template');
    // The saved choice stays the same when its API key is replaced or removed.
    templateSelection = template
      ? () => template() && selectedApiKeyCurrent(selected.option)
      : null;
    if (
      sentSaveModel?.providerId !== model.providerId ||
      sentSaveModel.modelId !== model.modelId
    )
      sentSaveModel = model;
    const sentChoice = sentSaveModel;
    sentSaveSelection = () =>
      sentSaveModel === sentChoice &&
      template?.() !== false &&
      selectedApiKeyCurrent(selected.option);
    return (previous = {
      ...lease,
      model,
      ...(current ? { selectionCurrent: current } : {}),
    });
  };
  return {
    async prepareSavedHistoryRetry(lease, signal) {
      const target = previous;
      if (target?.id !== lease.id || target.version !== lease.version) return;
      const current = () =>
        !signal.aborted &&
        previous === target &&
        target.selectionCurrent?.() === true;
      if (!current()) return;
      const storage = await openStorage();
      const recheck = async () =>
        current() &&
        (await storage.validateWarmLease(target.model, lease, signal)) &&
        current();
      if (!(await recheck())) return;
      return { current, recheck };
    },
    captureWarmExecution: lease => {
      const target = previous;
      if (
        !target ||
        target.id !== lease.id ||
        target.version !== lease.version ||
        !selectedChatGPTAccountId(target.model) ||
        !target.selectionCurrent?.()
      )
        return;
      return () => previous === target && target.selectionCurrent?.() === true;
    },
    captureTemplateSelection: ({ lease, requestId, providerId, modelId }) => {
      const target = previous;
      const selected = templateSelection;
      if (
        !target ||
        target.id !== lease.id ||
        target.version !== lease.version ||
        target.model.providerId !== providerId ||
        target.model.modelId !== modelId ||
        !selected?.()
      )
        return;
      // Native selection epoch and committed active request must still match. Do not
      // refresh/adopt a stale lease or use a similarly named replacement provider.
      const current = () => previous === target && selected();
      return {
        current,
        sameChoice: selected,
        recheckOwner: async (signal, afterWrite) =>
          current() &&
          !signal.aborted &&
          (await (
            await openStorage()
          ).validateWarmLease(
            target.model,
            lease,
            signal,
            requestId,
            afterWrite,
          )) &&
          current() &&
          !signal.aborted,
      };
    },
    selectionUnchanged: () => templateSelection?.() !== false,
    captureSentSaveSelection: () => sentSaveSelection,
    prepareWarmSend: (lease, signal) =>
      warmNativeChatGPTSelection(previous, lease, signal, openStorage),
    continuousSession: signal => loadSession(signal, selectedAi),
    ...(reportSelected && {
      continuousReportSession: (signal: AbortSignal) =>
        loadSession(signal, reportSelected, true),
    }),
  };
}
