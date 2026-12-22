import { nativeContextTokenCounter } from '@orot/model-runtime';
import { isOnDeviceAnalysisSelection } from '../../agent/execution/appDataModelAllowlist';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { RagConversationObserver } from '../../ragConversation/service';
import { supportsLocalStagedAnalysisProvider } from '../../providers/localStagedAnalysisProvider';
import { analysisInputOwner } from './analysisInputOwner';
import { consultedPossibilityBuildEnabled } from './consultedPossibilityBuild';
import {
  conversationIntentRequests,
  type ConversationEntryContext,
} from './conversationIntent';
import { prepareConversationHistory } from './prepareConversationHistory';
import type { requireSelectedAi } from './provider';

type Lease = Readonly<{ id: string; version: number }>;
type Send = ConversationScreenProps['onSend'];
type Selected = ReturnType<typeof requireSelectedAi>;
type Shortcut = Readonly<{
  signal: AbortSignal;
  current: () => boolean;
  requestId: NonNullable<RagConversationObserver['retentionRequestId']>;
  lease: Lease;
}>;
const liveShortcuts = new WeakMap<ConversationEntryContext, Shortcut>();
const historyProjected = new WeakSet<Shortcut>();

function exactLease(lease: Lease, actual: Lease | undefined) {
  return actual?.id === lease.id && actual.version === lease.version;
}

function shortcutSurface(observer: RagConversationObserver) {
  return (
    observer.inputOrigin === 'shortcut' &&
    !observer.photoInput &&
    !observer.expectedVoiceSelection &&
    !observer.selectedMaterial &&
    !observer.selectedHealthRecords &&
    !observer.selectedRecordingTranscript
  );
}

/** The explicit fixed Overview tap owns a standalone report, not earlier chat
 * context or a generic conversation choice. Its request still uses the same
 * current session, selected model, physical records and native execution owner. */
export function ownOverviewPossibilityShortcut(
  send: Send,
  id: number,
  lease: Lease,
  current: () => boolean,
): Send {
  if (!consultedPossibilityBuildEnabled()) return send;
  return async (question, history, signal, observer, entry) => {
    if (
      question !== conversationIntentRequests.possibilities ||
      entry?.intent !== 'possibilities' ||
      entry.directOverviewPossibilityRequest !== true ||
      entry.entryKey !== `conversation-choice:${id}` ||
      entry.typedPossibilityReport ||
      entry.reportRequest ||
      entry.dailyReport ||
      entry.appointmentId ||
      !signal ||
      signal.aborted ||
      !observer?.retentionRequestId ||
      !shortcutSurface(observer) ||
      !exactLease(lease, observer.retentionSession) ||
      !current()
    )
      return send(question, history, signal, observer, entry);
    let retired = false;
    const receipt: Shortcut = {
      signal,
      requestId: observer.retentionRequestId,
      lease: { ...lease },
      current() {
        retired ||= signal.aborted || !current();
        return !retired;
      },
    };
    liveShortcuts.set(entry, receipt);
    try {
      return await send(question, history, signal, observer, entry);
    } finally {
      liveShortcuts.delete(entry);
    }
  };
}

/** Recheck the fixed shortcut through a preflight without consuming its execution receipt. */
export function ownsOverviewPossibilityPreflight(
  entry: ConversationEntryContext | undefined,
  signal: AbortSignal | undefined,
  observer: RagConversationObserver | undefined,
) {
  const receipt = entry && liveShortcuts.get(entry);
  return Boolean(
    receipt &&
    receipt.signal === signal &&
    observer?.retentionRequestId === receipt.requestId &&
    shortcutSurface(observer) &&
    exactLease(receipt.lease, observer.retentionSession) &&
    receipt.current(),
  );
}

/** A copied entry, generic prompt or old persisted route cannot lend authority. */
export function consumeOverviewPossibilityShortcut(
  entry: ConversationEntryContext | undefined,
  signal: AbortSignal | undefined,
  observer: RagConversationObserver | undefined,
  enteredWithHistory: boolean,
) {
  const receipt = entry && liveShortcuts.get(entry);
  if (
    !entry ||
    !receipt ||
    receipt.signal !== signal ||
    (enteredWithHistory && !historyProjected.has(receipt)) ||
    receipt.requestId !== observer?.retentionRequestId ||
    !shortcutSurface(observer) ||
    !exactLease(receipt.lease, observer.retentionSession)
  )
    return undefined;
  liveShortcuts.delete(entry);
  return receipt;
}

/** Only the exact measured native selection may use the owned local writer. */
export function isOverviewConsultedSelection(selected: Selected) {
  const { option, provider, modelId, selection } = selected;
  const owner = analysisInputOwner(selected);
  return (
    isOnDeviceAnalysisSelection(owner.selected) &&
    selected.remoteProcessing === false &&
    option.provider === provider &&
    option.availability.status === 'available' &&
    option.privacyBoundary === 'on-device' &&
    selection.providerId === provider.id &&
    selection.modelId === modelId &&
    option.modelId === modelId &&
    option.nativeContextAdmission === true &&
    option.contextWindowTokens === 8192 &&
    supportsLocalStagedAnalysisProvider(provider, provider.id) &&
    (provider.capabilities.contextWindowTokens ?? Infinity) >= 8192 &&
    nativeContextTokenCounter(provider) ===
      nativeContextTokenCounter(owner.selected.provider) &&
    selected.onDeviceSelectionWitness !== undefined
  );
}

/** Prepare only the report's inputs. Leave prior chat visible/durable and let the
 * existing protected reader prove the active session, even when its requested
 * dialogue projection is empty. Remote and non-owned requests stay unchanged. */
export function prepareOverviewPossibilityHistory(
  ...[input, report, route, selected]: Parameters<
    typeof prepareConversationHistory
  >
) {
  const receipt = route?.entry && liveShortcuts.get(route.entry);
  const omitEarlierChat =
    !!receipt &&
    route?.question === conversationIntentRequests.possibilities &&
    !route.hasPhoto &&
    !report &&
    // Raw/injected prior text without an application-owned retained turn cannot take the new route.
    (!input.messages.length || Boolean(input.retainedHistory?.length)) &&
    typeof input.data.resolveHealthContextWindow === 'function' &&
    !!selected &&
    isOverviewConsultedSelection(selected);
  // A protected read may also discard unauthenticated raw dialogue. Only this
  // exact preset projection may admit a shortcut that arrived with history.
  if (omitEarlierChat && receipt) historyProjected.add(receipt);
  return prepareConversationHistory(
    omitEarlierChat
      ? {
          ...input,
          messages: [],
          retainedHistory: [],
          retainedVoiceCallIds: [],
        }
      : input,
    report,
    route,
    selected,
  );
}
