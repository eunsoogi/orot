import {
  authorizeModelCall,
  invokeProductionRequest,
  DEFAULT_MULTI_AGENT_BUDGET,
  type ExecutionConsentPort,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { saveApprovedHealthSummarySection } from './saveHealthSummarySection';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import { t } from '../../i18n';
import { operationRunId } from './featureRunIdentity';
import { conversationSaveOwner } from './conversationAnswerMemoryProviderOwner';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import { conversationReceiptSelection } from './conversationReceiptSelection';
import type { AiFeatureLocalData } from './localData';
import type { requireSelectedAi } from './provider';
import {
  classifyHealthSummaryMemory,
  savedSummaryConsent,
} from './classifyHealthSummaryMemory';
import { offerHealthSummarySections } from './offerHealthSummarySections';

/** A request explicitly asks for an excerpt. The selected model, wherever it runs, may select
 * one opaque offered slot, but cannot supply medical prose, a source ID, or a different action. */
export async function rememberHealthSummarySection(input: {
  readonly observer?: RagConversationObserver;
  readonly question: string;
  readonly protectedRequest: boolean;
  readonly signal: AbortSignal;
  readonly loadData: () => Promise<AiFeatureLocalData>;
  readonly select: () => Promise<ReturnType<typeof requireSelectedAi>>;
  readonly consent: ExecutionConsentPort;
}): Promise<RagConversationOutcome | 'ordinary' | 'whole-summary' | undefined> {
  const { observer, signal, loadData, select, consent } = input;
  // One text for every model and stage. It never says that nothing was sent.
  const denied = (): RagConversationOutcome => ({
    status: 'failure',
    kind: signal.aborted ? 'cancelled' : 'health_summary_section_unverified',
    discardUnverifiedDraft: true,
  });
  const consentRequired = {
    status: 'failure',
    kind: 'consent_required',
  } as const;
  const fallback = () =>
    input.protectedRequest ? denied() : ('ordinary' as const);
  const target = observer?.reportBookmark;
  const scope = target?.section;
  const retention = observer?.retentionSession;
  const expected = observer?.expectedConversationModel;
  if (
    !observer ||
    !isUsersOwnRequest(observer) ||
    observer.photoInput ||
    observer.selectedRecordingTranscript ||
    !observer.retentionRequestId ||
    !target ||
    !scope ||
    retention?.id !== target.lease.id ||
    retention.version !== target.lease.version ||
    !expected
  )
    return undefined;
  if (!scope.current() || signal.aborted) return fallback();
  const controller = new AbortController();
  const stop = () => controller.abort();
  // Ends the section itself, unlike a stop: what is stored is still confirmed.
  const retired = new AbortController();
  const retire = () => {
    retired.abort();
    stop();
  };
  const nativeSignal = scope.signal;
  signal.addEventListener('abort', stop, { once: true });
  nativeSignal.addEventListener('abort', retire, { once: true });
  let unwatch: (() => void) | undefined;
  let retireConsent: (() => void) | undefined;
  let ownsSectionIntent = false;
  try {
    const selected = await select();
    // The proof that every other save of this turn uses. Without it no save
    // is possible, and the ordinary turn answers that for every model.
    const owner = conversationSaveOwner(selected, observer);
    if (!owner) return undefined;
    const sameOwner = () =>
      !retired.signal.aborted &&
      (owner.ownerOnly?.() ?? owner.sameOwner?.() ?? owner.current()) &&
      scope.current() &&
      expected.isCurrent?.() !== false;
    const current = () =>
      !signal.aborted &&
      !controller.signal.aborted &&
      owner.current() &&
      sameOwner();
    unwatch = providerSelectionStore.subscribeChanges(() => {
      if (!sameOwner()) retire();
      else if (!current()) stop();
    });
    const source = {
      artifactId: target.artifactId,
      lease: target.lease,
      revision: scope.revision,
      current,
      confirmProtected: scope.confirmProtected,
    };
    if (
      !current() ||
      (expected.isDurablyCurrent && !(await expected.isDurablyCurrent())) ||
      !current()
    )
      return fallback();
    const intent = await classifyHealthSummaryMemory({
      question: input.question,
      selected: conversationReceiptSelection(selected, {
        beforeModelRequest: observer.beforeModelRequest,
      }),
      current,
      confirm: source.confirmProtected,
      signal: controller.signal,
      consent,
    });
    // Leaving the app retires only the save. A message that asks for none
    // goes on, and the ordinary turn checks its own model and permission.
    if (!current())
      return signal.aborted || input.protectedRequest
        ? { status: 'failure', kind: 'cancelled' }
        : 'ordinary';
    if (!intent) return fallback();
    if (intent === 'consent_required') return consentRequired;
    if (intent !== 'section') return intent;
    ownsSectionIntent = true;
    const storage = await (
      await loadData()
    ).openConversationArtifactStorage?.();
    if (!storage || !current()) return denied();
    const candidates = await storage.readExactHealthSummarySections(source);
    if (!current() || !candidates.length) return denied();

    const offer = offerHealthSummarySections(input.question, candidates);
    const { payload } = offer;
    const request = {
      operationRunId: operationRunId(),
      providerId: selected.provider.id,
      modelId: selected.modelId,
      recipient: selected.recipient,
      remoteProcessing: selected.remoteProcessing,
      ...savedSummaryConsent,
      payload,
      signal: retired.signal,
    } satisfies OutboundProcessingRequest;
    // The canonical byte budget rejects an oversized *entire* offer rather
    // than quietly hiding a later section or substituting a shorter one.
    const identity = {
      operationRunId: request.operationRunId,
      providerId: request.providerId,
      modelId: request.modelId,
      recipient: request.recipient,
      remoteProcessing: request.remoteProcessing,
      consentScope: request.consentScope,
      allowedScope: request.allowedScope,
      budget: DEFAULT_MULTI_AGENT_BUDGET,
    };
    const grant = await authorizeModelCall(
      payload,
      identity,
      consent,
      controller.signal,
    );
    if (grant.status === 'consent_required' && current())
      return consentRequired;
    if (grant.status !== 'authorized') return denied();
    const admitted = () =>
      current() &&
      grant.isCurrent() &&
      consent.isAuthorizationCurrent?.(request) !== false;
    if (!current()) return denied();
    if ((await consent.authorize(request)) !== 'authorized')
      return current() ? consentRequired : denied();
    // A permission can only be watched once this request holds it.
    retireConsent = consent.subscribeAuthorizationInvalidation?.(
      request,
      retire,
    );
    if (
      !admitted() ||
      !(await source.confirmProtected()) ||
      !admitted() ||
      !grant.consume(payload, identity, controller.signal)
    )
      return denied();
    const { provider } = conversationReceiptSelection(selected, {
      ...observer,
      expectedConversationModel: { ...expected, isCurrent: admitted },
    });
    // Forward the exact approved slots through the same checked bridge as
    // the classifier. The feature still proves the saved section by reading it back.
    const result = await invokeProductionRequest(
      provider,
      payload,
      controller.signal,
    );
    if (
      !admitted() ||
      result.finishReason !== 'tool_calls' ||
      result.toolCalls.length !== 1
    )
      return denied();
    const section = candidates[offer.selectedOrdinal(result)];
    if (!section) return denied();
    // A spoken save shows the exact stored section before anything is kept.
    if (
      observer.spokenRequest &&
      (!(await observer.confirmHistorySave?.(
        `${section.title}\n\n${section.summary}`,
        controller.signal,
      )) ||
        !admitted())
    )
      return denied();
    const resultSave = await saveApprovedHealthSummarySection({
      storage,
      observer,
      owner,
      signal,
      sameOwner: () =>
        sameOwner() && consent.isAuthorizationCurrent?.(request) !== false,
      source,
      section,
    });
    if (resultSave.status === 'cancelled')
      return { status: 'failure', kind: 'cancelled' };
    if (resultSave.status !== 'committed') return denied();
    return {
      status: 'answer',
      answer: t('savedMemory.generatedReportHealthSummarySectionSaved'),
      committedAnswerMemory: true,
      citations: [],
    };
  } catch {
    return ownsSectionIntent ? denied() : fallback();
  } finally {
    retire();
    signal.removeEventListener('abort', stop);
    nativeSignal.removeEventListener('abort', retire);
    unwatch?.();
    retireConsent?.();
  }
}
