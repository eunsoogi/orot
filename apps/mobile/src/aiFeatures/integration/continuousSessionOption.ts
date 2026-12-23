import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';
import { selectedChatGPTAccountId } from './savedChatGPTModelLabel';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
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
  | 'prepareLocalReportModel'
  | 'captureWarmExecution'
  | 'prepareSavedHistoryRetry'
  | 'captureTemplateSelection'
> {
  if (!selectedAi) return {};
  let previous:
    | Awaited<
        ReturnType<NonNullable<ConversationSessionOptions['continuousSession']>>
      >
    | undefined;
  let templateSelection: (() => boolean) | null = null;
  let saveSelection: (() => boolean) | null = null;
  const loadSession = async (
    signal: AbortSignal,
    select: NonNullable<typeof selectedAi>,
    report = false,
  ) => {
    previous = undefined;
    templateSelection = null;
    saveSelection = null;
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
    templateSelection = witness?.(model.providerId, 'template') ?? null;
    // An API-key selection proves the same saves without adding a routing call.
    const saves = witness?.(model.providerId, 'save');
    saveSelection = saves
      ? () => saves() && selectedApiKeyCurrent(selected.option)
      : null;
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
      const selected = templateSelection ?? saveSelection;
      const savesOnly = templateSelection ? undefined : (true as const);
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
        ...(savesOnly && { savesOnly }),
        recheckOwner: async signal =>
          current() &&
          !signal.aborted &&
          (await (
            await openStorage()
          ).validateWarmLease(target.model, lease, signal, requestId)) &&
          current() &&
          !signal.aborted,
      };
    },
    async prepareLocalReportModel(lease, signal) {
      const target = previous;
      const selected = target?.selectionCurrent;
      if (
        !isOnDeviceAppDataProvider(target?.model.providerId) ||
        !target ||
        target.id !== lease.id ||
        target.version !== lease.version ||
        !selected?.() ||
        signal.aborted
      )
        return;
      const current = () => !signal.aborted && selected();
      const storage = await openStorage();
      if (
        previous !== target ||
        !current() ||
        !(await storage.validateWarmLease(target.model, lease, signal)) ||
        previous !== target ||
        !current()
      )
        return;
      // A benign re-resolution of the same selected provider does not
      // replace this native selection epoch. The binder reproves the new request.
      return { modelId: target.model.modelId, lease, current };
    },
    prepareWarmSend: (lease, signal) =>
      warmNativeChatGPTSelection(previous, lease, signal, openStorage),
    continuousSession: signal => loadSession(signal, selectedAi),
    ...(reportSelected && {
      continuousReportSession: (signal: AbortSignal) =>
        loadSession(signal, reportSelected, true),
    }),
  };
}
