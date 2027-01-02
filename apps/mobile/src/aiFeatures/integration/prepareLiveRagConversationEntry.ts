import { startPreparedRagOpening as start } from './preparedOpeningConsent';
import { conversationEarlyResponse } from './conversationEarlyResponse';
import { prepareOverviewPossibilityHistory as prepareConversationHistory } from './overviewConsultedPossibilityOwner';
import * as voiceSelection from './conversationVoiceSelection';
import { prepareConversationPhoto as preparePhoto } from './conversationPhotoService';
import { withProviderStage } from '../../providers/diagnostics';
import * as targets from './conversationEntryTargets';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { RagConversationMessage } from '../../ragConversation/task';
import type { ConversationEntryContext } from './conversationIntent';
/** The existing target, selected-provider and original source preflight. Keep
 * the same opening owner available to the caller even if preparation fails. */
export async function prepareLiveRagConversationEntry(input: {
  deps: RagConversationServiceDependencies;
  request: string;
  photo?: RagConversationObserver['photoInput'];
  signal: AbortSignal;
  observer?: RagConversationObserver;
  entry?: ConversationEntryContext;
  parentSignal?: AbortSignal;
  previousMessages: readonly RagConversationMessage[];
  consent: Parameters<typeof start>[3];
  onStage(stage: 'selection' | 'data'): void;
  onOpening(opening: ReturnType<typeof start>): void;
}) {
  const {
    deps,
    request,
    photo,
    signal,
    observer,
    entry,
    parentSignal,
    previousMessages,
    consent,
    onStage,
    onOpening,
  } = input;
  const { loadLocalData, registry } = deps;
  const target = await targets.resolveConversationTargets({
    loadLocalData,
    resolveDailyReport: deps.resolveDailyReport,
    registry,
    context: entry,
    signal,
  });
  if (target.failure)
    return {
      status: 'early' as const,
      outcome: voiceSelection.conversationTargetFailure(signal, target.failure),
    };
  const report = target.report;
  onStage('selection');
  if (!report && !photo) {
    const early = await conversationEarlyResponse({
      question: request,
      observer,
      loadLocalData,
      targetData: target.data,
      registry,
      signal,
      onData: () => onStage('data'),
    });
    if (early) return { status: 'early' as const, outcome: early };
  }
  onStage('selection');
  const owner = { entry, observer, parentSignal, hasPhoto: !!photo };
  const model = await voiceSelection.resolveRagModel(deps, signal, owner);
  const { selected, selectedAi } = model;
  if (!selected)
    return {
      status: 'early' as const,
      outcome: {
        status: 'failure' as const,
        kind: 'consent_required' as const,
      },
    };
  const scope = { current: report?.isCurrent, entryContext: entry };
  const opening = start(selected, request, observer, consent, signal, scope);
  onOpening(opening);
  onStage('data');
  const data =
    target.data ?? (await withProviderStage('rag', 'data', loadLocalData));
  const photoEvidence = await preparePhoto({
    photo,
    question: request,
    sessionId: observer?.retentionSession?.id,
    selected,
    data,
    registry,
    signal,
  });
  const preparedHistory = await prepareConversationHistory(
    {
      messages: previousMessages,
      session: observer?.retentionSession,
      retainedHistory: observer?.retainedHistory,
      retainedVoiceCallIds: observer?.retainedVoiceCallIds,
      data,
      registry,
      signal,
    },
    report,
    { entry, hasPhoto: !!photo, question: request },
    selected,
  );
  const prepared =
    (await preparedHistory.prepareAfterOpening(opening)) ?? preparedHistory;
  return {
    status: 'ready' as const,
    target,
    report,
    selected,
    selectedAi,
    opening,
    data,
    photoEvidence,
    prepared,
    preparedHistory,
  };
}
