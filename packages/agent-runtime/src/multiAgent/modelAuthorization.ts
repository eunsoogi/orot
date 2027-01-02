import {
  fitsProviderReportInput,
  fitsRoutedAnalysisContext,
  nativeAnalysisWindow,
} from './analysisContextBudget';
import { isExecutionConsentCurrent } from './consentCurrentness';
import { executionLimit } from './executionLimits';
import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type {
  ExecutionConsentPort,
  MultiAgentExecutionIdentity,
  OutboundProcessingRequest,
} from './contracts';
import { nativeAnalysisFit } from './nativeContextTokens';
import { nativeReportContext } from './nativeReportContext';
import { observeUntilAbort } from './operationObservation';
import { utf8ByteLength } from './protocol';

/** A grant is a live capability, never a checkpoint value or a reusable approval decision. */
export interface ModelAuthorizationGrant {
  readonly status: 'authorized';
  /** The request that the consent port answered about. A function, so that a
   * serialized grant holds none of it. */
  approvedRequest(): OutboundProcessingRequest;
  readonly supportsLiveChecks?: true;
  /** Rechecks the live boundary after adapter awaits; never creates a second grant. */
  isCurrent(): boolean;
  subscribeInvalidation(listener: () => void): () => void;
  consume(
    request: LanguageModelRequest,
    execution: MultiAgentExecutionIdentity,
    signal: AbortSignal,
  ): boolean;
}

export type ModelAuthorizationResult =
  | ModelAuthorizationGrant
  | { readonly status: 'cancelled'; readonly providerStop: 'not_started' }
  | { readonly status: 'consent_required' }
  | { readonly status: 'budget_exceeded' }
  | { readonly status: 'unavailable'; readonly errorCode: 'invalid_request' };

function snapshot(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** Authorization has no provider side effect. Dispatch must consume a fresh matching grant.
 * `selected` is the provider's context window, or the selected provider itself: on the
 * local native route its native count then refuses an overflowing request before consent
 * and dispatch, so it never reaches the SDK's send-time refusal. */
export async function authorizeModelCall(
  request: LanguageModelRequest,
  execution: MultiAgentExecutionIdentity,
  consent: ExecutionConsentPort,
  signal: AbortSignal,
  selected?: number | LanguageModelProvider,
  providerOwnedReport = false,
): Promise<ModelAuthorizationResult> {
  if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
  const contextWindowTokens =
    typeof selected === 'object' ? selected.capabilities.contextWindowTokens : selected;
  // Send-time admission belongs to the selected SDK on an owned report.
  // Planning counts can choose a representation; they don't substitute for it.
  const sdkReport = nativeReportContext(
    typeof selected === 'object' ? selected : undefined,
    execution,
  );
  const payload = snapshot(request);
  const identity = snapshot(execution);
  if (!payload || !identity) {
    return { status: 'unavailable', errorCode: 'invalid_request' };
  }
  // Analysis capacity applies even when timing and tool-call limits are unbounded.
  if (
    !sdkReport &&
    execution.budget.contextProfile === 'analysis_8k' &&
    nativeAnalysisWindow(execution, contextWindowTokens) === undefined &&
    !(
      (providerOwnedReport &&
      execution.remoteProcessing &&
      typeof selected === 'object' &&
      selected.id === execution.providerId
        ? fitsProviderReportInput(
            request,
            selected,
            execution.modelId,
            execution.budget.contextWindowTokens,
            true,
          )
        : undefined) ??
      fitsRoutedAnalysisContext(
        request,
        execution.remoteProcessing,
        contextWindowTokens,
        execution.budget.contextWindowTokens,
      )
    )
  )
    return { status: 'budget_exceeded' };
  if (
    !sdkReport &&
    execution.budget.contextProfile === 'analysis_8k' &&
    typeof selected === 'object' &&
    (await nativeAnalysisFit(selected, execution, request)) === false
  )
    return signal.aborted
      ? { status: 'cancelled', providerStop: 'not_started' }
      : { status: 'budget_exceeded' };
  // A local size limit is not an account/provider configuration failure. Reject before consent or dispatch.
  const limit =
    execution.budget.maxModelRequestBytes === undefined
      ? executionLimit(execution.budget, 'maxPayloadBytes')
      : execution.budget.maxModelRequestBytes;
  if (
    execution.budget.executionLimits !== 'unbounded' &&
    limit !== null &&
    utf8ByteLength(payload) > limit
  )
    return { status: 'budget_exceeded' };
  const outbound: OutboundProcessingRequest = {
    operationRunId: execution.operationRunId,
    providerId: execution.providerId,
    modelId: execution.modelId,
    recipient: execution.recipient,
    remoteProcessing: execution.remoteProcessing,
    ...(execution.consentScope ? { consentScope: execution.consentScope } : {}),
    allowedScope: execution.allowedScope,
    payload: request,
    signal,
  };
  if (execution.remoteProcessing) {
    try {
      const approval = await observeUntilAbort(consent.authorize(outbound), signal);
      if (approval.kind === 'cancelled')
        return { status: 'cancelled', providerStop: 'not_started' };
      if (approval.kind !== 'value' || approval.value !== 'authorized') {
        return { status: 'consent_required' };
      }
    } catch {
      return { status: 'consent_required' };
    }
  }
  if (signal.aborted) return { status: 'cancelled', providerStop: 'not_started' };
  if (snapshot(request) !== payload || snapshot(execution) !== identity) {
    return { status: 'consent_required' };
  }
  let consumed = false;
  let invalid = false;
  const current = () => {
    if (invalid) return false;
    const valid =
      !signal.aborted &&
      snapshot(request) === payload &&
      snapshot(execution) === identity &&
      isExecutionConsentCurrent(consent, outbound);
    if (!valid) invalid = true;
    return valid;
  };
  return {
    status: 'authorized',
    approvedRequest: () => outbound,
    ...(!execution.remoteProcessing ||
    (consent.isAuthorizationCurrent && consent.subscribeAuthorizationInvalidation)
      ? { supportsLiveChecks: true as const }
      : {}),
    isCurrent: current,
    subscribeInvalidation(listener) {
      try {
        const stop = consent.subscribeAuthorizationInvalidation?.(outbound, listener) ?? (() => {});
        if (!current()) listener();
        return stop;
      } catch {
        listener();
        return () => {};
      }
    },
    consume: (currentRequest, currentExecution, currentSignal) => {
      const available = !consumed;
      consumed = true;
      const valid =
        available &&
        currentSignal === signal &&
        !currentSignal.aborted &&
        snapshot(currentRequest) === payload &&
        snapshot(currentExecution) === identity &&
        current();
      if (!valid) invalid = true;
      return valid;
    },
  };
}
