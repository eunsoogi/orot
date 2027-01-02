import { settleWorkflowOperation } from './workflowOperationJournal';
import { currentConversationRequest } from './conversationHistorySizing';
import { conversationWirePlan } from './conversationWireSizing';
import { bindLiveScoutGrant, answerFirstOutcome, prepareModelToolOffers } from './modelToolOffers';
import { liveModelSteering } from './liveModelSteering';
import { providerReportOutput, usesProviderReportOutput } from './providerReportOutput';
import { nativeReportRequest } from './nativeReportContext';
import { cutReplyRecord, recognizeReplyEnding, replyEnding } from './replyEnding';
import type { LanguageModelRequest, LanguageModelStreamEvent } from '@orot/model-runtime';
import type { ExecutionConsentPort } from './contracts';
import { referencesFromBatch } from './evidence';
import { callModel, dispatchAuthorizedModelCall, type ModelCallOutcome } from './modelCall';
import { canonicalJson } from './protocol';
import type { RuntimeContext } from './runtimeContext';
import {
  restoreJournaledModelOutcome,
  restoreVerifiedModelDecision,
  type VerifiedModelReplay,
} from './verifiedModelReplay';

export class AuthorizationPaused extends Error {}
export function isAuthorizationPaused(error: unknown): boolean {
  return error instanceof AuthorizationPaused;
}

/** Replays only completed exact calls; authorization is fresh and never part of a saved result. */
export async function journaledModelCall<TResult>(
  context: RuntimeContext<TResult>,
  initialRequest: LanguageModelRequest,
  consent: ExecutionConsentPort,
  onTextEvent?: (
    event: Extract<LanguageModelStreamEvent, { type: 'text_delta' | 'text_snapshot' }>,
  ) => void,
  prepare?: (
    signal: AbortSignal,
    request: LanguageModelRequest,
  ) => Promise<ModelCallOutcome | 'ready' | undefined>,
  revalidateRejectedCompletion?: () => Promise<boolean>,
  decideVerifiedReplay?: VerifiedModelReplay,
): Promise<ModelCallOutcome | undefined> {
  const { options, signal, activeModelOperation: operation } = context;
  const ending = replyEnding(context);
  const prior = context.nativeLocalReadAuthority;
  const priorCurrent = () => prior?.current() !== false;
  if (!priorCurrent())
    return signal.aborted
      ? { status: 'cancelled', providerStop: 'not_started' }
      : { status: 'consent_required' };
  const journal = options.operationJournal;
  const currentRequest = currentConversationRequest(context.activeConversationTask, initialRequest);
  const offer = options.refreshExternalToolOffers
    ? await prepareModelToolOffers(options, currentRequest, signal)
    : { request: currentRequest, current: undefined, accepts: undefined };
  if (!offer)
    return signal.aborted
      ? { status: 'cancelled', providerStop: 'not_started' }
      : { status: 'unavailable', errorCode: 'required_tool_missing' };
  const confirmOffer = prior ? () => priorCurrent() && offer.current?.() !== false : offer.current;
  const outputRequest = providerReportOutput(options, offer.request);
  const providerOwnedReport = usesProviderReportOutput(options);
  if ('errorCode' in outputRequest)
    return { status: 'unavailable', errorCode: outputRequest.errorCode };
  let request = nativeReportRequest(options.provider, options.execution, outputRequest.request);
  const size = conversationWirePlan(context);
  const checked = async (outcome: ModelCallOutcome, live = true): Promise<ModelCallOutcome> => {
    outcome = answerFirstOutcome(context, request, outcome);
    if (outcome.status !== 'response') return outcome;
    if (context.finalizeForConversationSize && outcome.response.toolCalls.length)
      return { status: 'unavailable', errorCode: 'invalid_request' };
    if (offer.accepts && !(await offer.accepts(outcome.response)))
      return { status: 'unavailable', errorCode: 'invalid_request' };
    if (confirmOffer?.() === false) return { status: 'consent_required' };
    if (live && offer.current && options.task?.retireStagedNativeCallback)
      bindLiveScoutGrant(outcome.response, offer.current);
    return outcome;
  };

  const authorize = (asked: AbortSignal) =>
    size.authorize(request, consent, asked, providerOwnedReport);

  if (!journal || !operation) {
    request = await size.plan(request);
    if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
    const prepared = prepare ? await prepare(signal, request) : 'ready';
    if (prepared !== 'ready') return prepared;
    return checked(
      await callModel(
        recognizeReplyEnding(options.provider, ending),
        request,
        options.execution,
        consent,
        signal,
        undefined,
        onTextEvent,
        options.onModelStage,
        confirmOffer,
        providerOwnedReport,
        () => authorize(signal),
      ),
    );
  }
  const operationId = `${operation.operationKey}:call-${++operation.callIndex}`;
  const evidenceReferences = referencesFromBatch(context.currentEvidence);
  const binding = await size.bind(journal, operationId, request, evidenceReferences);
  if (!binding) return { status: 'unavailable', errorCode: 'invalid_request' };
  const { steering } = binding;
  request = binding.request;
  if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
  const identity = {
    ...(context.modelCallPurpose ? { purpose: context.modelCallPurpose } : {}),
    operationId,
    input: canonicalJson({ request, execution: options.execution }),
    evidenceReferences,
  };
  const record = await journal.loadOrCreate(identity);
  if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
  if (record.status === 'completed') {
    if (context.midTurnSteeringBudget) {
      try {
        context.midTurnSteeringBudget.used =
          JSON.parse(record.result).liveSteeringReserved === true;
      } catch {
        return { status: 'unavailable', errorCode: 'invalid_request' };
      }
    }
    await steering?.acknowledge(operationId);
    return checked(
      (options.journalVerifiedModelDecisions
        ? restoreVerifiedModelDecision(record.result)
        : restoreJournaledModelOutcome(record.result)) ?? {
        status: 'unavailable',
        errorCode: 'invalid_request',
      },
      false,
    );
  }
  if (record.status !== 'ready') return { status: 'unavailable', errorCode: 'invalid_request' };
  const approval =
    options.checkpointer && journal.loadPrepared
      ? context.pause?.approvalSignal(signal)
      : undefined;
  const approvalSignal = approval?.signal ?? signal;
  const notify = (waiting: boolean) => {
    try {
      if (context.onModelApprovalWait) return context.onModelApprovalWait(waiting);
      context.onApprovalWait?.(waiting);
    } catch {
      /* UI observers cannot grant access. */
    }
  };
  try {
    if (
      approvalSignal.aborted &&
      !signal.aborted &&
      context.pause?.confirmCooperativePostToolPause()
    )
      throw new AuthorizationPaused();
    const checkpointOnly = notify(Boolean(approval)) === 'checkpoint-only';
    // Only an OS pause while the exact app-declared decision-free wait is
    // pending changes provenance. This never grants consent or replay rights.
    const pauseAuthorization = () => {
      if (checkpointOnly) context.pause?.confirmCooperativeDecisionFreeWait();
      throw new AuthorizationPaused();
    };
    await approval?.returned();
    const prepared = prepare ? await prepare(approvalSignal, request) : 'ready';
    if (approvalSignal.aborted && !signal.aborted && options.checkpointer) pauseAuthorization();
    if (prepared !== 'ready') return prepared;
    const { request: sent, grant } = await authorize(approvalSignal);
    await approval?.returned();
    approval?.finishApproval();
    notify(false);
    // No intent has been written and no provider has been called for this operation.
    if (approvalSignal.aborted && !signal.aborted && options.checkpointer) pauseAuthorization();
    if (grant.status !== 'authorized') return grant;
    if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
    if (confirmOffer?.() === false) return { status: 'consent_required' };
    const claimed = await journal.begin({
      ...identity,
      revision: record.revision,
    });
    if (claimed.status !== 'claimed')
      return { status: 'unavailable', errorCode: 'invalid_request' };
    if (confirmOffer?.() === false) return { status: 'consent_required' };
    const live = liveModelSteering(context, operationId, sent, consent, prepare);
    let outcome: ModelCallOutcome;
    try {
      outcome = await dispatchAuthorizedModelCall(
        recognizeReplyEnding(live.provider, ending),
        sent,
        options.execution,
        grant,
        approvalSignal,
        undefined,
        onTextEvent,
        options.onModelStage,
        // The approval child has finished: native tool callbacks must remain
        // fenced by the exact graph owner across its separately granted calls.
        signal,
        confirmOffer,
      );
    } finally {
      await live.close();
    }
    outcome = await checked(outcome);
    if (outcome.status === 'response') {
      const keepDecision = options.journalVerifiedModelDecisions;
      const decision = outcome.resumeWithRequiredEvidence
        ? 'require_evidence'
        : keepDecision
          ? await decideVerifiedReplay?.(outcome.response)
          : undefined;
      if (keepDecision && signal.aborted)
        return {
          status: 'cancelled',
          providerStop: 'underlying_call_unconfirmed',
        };
      if (keepDecision && !grant.isCurrent()) return { status: 'consent_required' };
      const stored = await settleWorkflowOperation(journal, {
        ...identity,
        claim: claimed.claim,
        result: JSON.stringify({
          ...(keepDecision ? { verifiedModelDecision: decision ?? 'settled' } : outcome),
          liveSteeringReserved: context.midTurnSteeringBudget?.used === true,
        }),
      });
      if (stored === 'denied') {
        // A stale source may refuse the journal write, independently of the provider.
        if (revalidateRejectedCompletion && !(await revalidateRejectedCompletion())) return;
        return { status: 'unavailable', errorCode: 'invalid_request' };
      }
      if (stored === 'durable') await steering?.acknowledge(operationId);
      if (stored === 'live-only' && !grant.isCurrent()) return { status: 'consent_required' };
      if (keepDecision || stored === 'live-only')
        return { ...outcome, confirmAuthorization: grant.isCurrent };
    }
    // Close the record of a cut reply without its text. The second request is a new
    // operation, which an open record would refuse, also after the app was closed.
    const cut = ending && cutReplyRecord(outcome);
    if (cut)
      await settleWorkflowOperation(journal, { ...identity, claim: claimed.claim, result: cut });
    // Any other unconfirmed failure leaves the durable intent untouched and cannot be replayed.
    return outcome;
  } finally {
    notify(false);
    approval?.dispose();
  }
}
