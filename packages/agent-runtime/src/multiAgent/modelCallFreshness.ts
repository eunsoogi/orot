import { isExecutionConsentCurrent } from './consentCurrentness';
import { observeModelStage } from './modelStageDiagnostics';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { referencesFromBatch } from './evidence';
import { ownedConsultedResearchReferences } from './ownedInitialConsultedRead';
import { observeUntilAbort } from './modelCall';
import { journaledModelCall } from './journaledModelCall';
import type { ModelCallOutcome, ModelTextObserver } from './modelCall';
import { reportObserver } from './streamedEvidenceDecision';
import type { ExecutionConsentPort, OutboundProcessingRequest } from './contracts';
import { canceled, reportProgress, stop } from './runtimeContext';
import { isCutReply, replyEnding } from './replyOutputLimit';
import type { RuntimeContext } from './runtimeContext';
import type { VerifiedModelReplay } from './verifiedModelReplay';

/** Lets an abort stop local reads or network queries before an evidence adapter starts. */
export function deferEvidenceAdapter<TResult>(
  signal: AbortSignal,
  dispatch: () => Promise<TResult>,
): Promise<TResult> {
  return Promise.resolve().then(() => {
    if (signal.aborted) return new Promise<TResult>(() => {});
    return dispatch();
  });
}

/** Keeps evidence-backed payloads current across consent waits and provider calls. */
export async function revalidateCurrentEvidence<TResult>(
  context: RuntimeContext<TResult>,
  providerStop: 'not_started' | 'underlying_call_unconfirmed',
  boundary?: 'publication',
): Promise<boolean> {
  const { options, signal } = context;
  const retained = ownedConsultedResearchReferences(context);
  const current = referencesFromBatch(context.currentEvidence);
  // A checked-empty owned read has no IDs but still needs its live owner witness.
  if (!retained && !current.length) return true;
  const references = retained?.length ? [...retained, ...current] : current;
  if (signal.aborted) {
    canceled(context, providerStop);
    return false;
  }

  const revalidation = deferEvidenceAdapter(signal, () =>
    boundary
      ? options.revalidateEvidence(references, signal, boundary)
      : options.revalidateEvidence(references, signal),
  );
  const result = await observeModelStage(options.onModelStage, 'evidence_check', () =>
    observeUntilAbort(revalidation, signal),
  );
  if (result.kind === 'cancelled') canceled(context, providerStop);
  else if (result.kind !== 'value' || !result.value) {
    stop(context, 'Evidence changed while the model request was in progress.', 'stale_evidence');
  }
  return result.kind === 'value' && result.value === true;
}

/** Sends the same request once more after a cut reply. The prepared history, the data
 * and the recipient do not change, and consent is checked again. Only a genuine output
 * cutoff may repeat; a documented context refusal must stay final with its existing text.
 * A report gets the same, although nothing limits its length here. */
export async function callModelWithEvidenceFreshness<TResult>(
  context: RuntimeContext<TResult>,
  request: LanguageModelRequest,
  onTextEvent?: ModelTextObserver,
  decideVerifiedReplay?: VerifiedModelReplay,
): Promise<ModelCallOutcome | undefined> {
  const first = await callOnce(context, request, onTextEvent, decideVerifiedReplay);
  if (
    !isCutReply(first) ||
    first.errorCode !== 'output_length_limit' ||
    !replyEnding(context) ||
    context.correctingNativeRead ||
    context.extraReplyRequestUsed ||
    context.signal.aborted
  )
    return first;
  context.extraReplyRequestUsed = true;
  onTextEvent?.restart?.();
  // The text already shown stays until the second reply delivers its first text, and a
  // report keeps showing the step that it shows while it runs.
  if (context.options.replyOutputLimit !== undefined)
    reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  context.repeatingReply = true;
  try {
    return await callOnce(context, request, onTextEvent, decideVerifiedReplay);
  } finally {
    context.repeatingReply = undefined;
  }
}

/** Keeps evidence-backed payloads current across consent waits and provider calls. */
async function callOnce<TResult>(
  context: RuntimeContext<TResult>,
  initialRequest: LanguageModelRequest,
  onTextEvent?: ModelTextObserver,
  decideVerifiedReplay?: VerifiedModelReplay,
): Promise<ModelCallOutcome | undefined> {
  const { options } = context;
  const prior = context.nativeLocalReadAuthority;
  const priorCurrent = () => prior?.current() !== false;
  if (!priorCurrent())
    return context.signal.aborted
      ? { status: 'cancelled', providerStop: 'not_started' }
      : { status: 'consent_required' };
  const ensureCurrent = (providerStop: 'not_started' | 'underlying_call_unconfirmed') =>
    revalidateCurrentEvidence(context, providerStop);

  let staleAfterConsent = false;
  const photoApprovals = new WeakMap<LanguageModelRequest, OutboundProcessingRequest>();
  const consent: ExecutionConsentPort = {
    subscribeAuthorizationInvalidation: (request, listener) => {
      const stops: (() => void)[] = [];
      if (request.remoteProcessing)
        stops.push(
          options.consent.subscribeAuthorizationInvalidation?.(request, listener) ?? (() => {}),
        );
      const photo = photoApprovals.get(request.payload);
      if (photo && options.photoInput)
        stops.push(
          options.photoInput.consent.subscribeAuthorizationInvalidation?.(photo, listener) ??
            (() => {}),
        );
      return () => {
        for (const unsubscribe of stops) unsubscribe();
      };
    },
    isAuthorizationCurrent: (request) => {
      if (request.remoteProcessing && !isExecutionConsentCurrent(options.consent, request))
        return false;
      if (!options.photoInput) return true;
      const photo = photoApprovals.get(request.payload);
      return photo !== undefined && isExecutionConsentCurrent(options.photoInput.consent, photo);
    },
    authorize: async (outbound) => {
      if (!priorCurrent()) return 'renewal_required';
      const decision = await observeModelStage(options.onModelStage, 'consent_wait', () =>
        options.consent.authorize(outbound),
      );
      if (!priorCurrent()) return 'renewal_required';
      if (decision !== 'authorized') return decision;
      if (!(await ensureCurrent('not_started'))) {
        staleAfterConsent = true;
        return 'renewal_required';
      }
      return priorCurrent() ? decision : 'renewal_required';
    },
  };

  const prepare = async (
    signal: AbortSignal,
    preparedRequest: LanguageModelRequest,
  ): Promise<ModelCallOutcome | 'ready' | undefined> => {
    // Approval and preview fences inspect the exact steering-bound payload.
    const request = preparedRequest;
    if (!options.execution.remoteProcessing && !(await ensureCurrent('not_started'))) return;
    if (options.photoInput) {
      let before: string;
      try {
        before = JSON.stringify({ request, evidence: context.currentEvidence });
      } catch {
        return { status: 'consent_required' };
      }
      const photoRequest: OutboundProcessingRequest = {
        operationRunId: options.execution.operationRunId,
        providerId: options.execution.providerId,
        modelId: options.execution.modelId,
        recipient: options.execution.recipient,
        remoteProcessing: options.execution.remoteProcessing,
        ...(options.execution.consentScope ? { consentScope: options.execution.consentScope } : {}),
        allowedScope: options.execution.allowedScope,
        payload: request,
        signal,
      };
      photoApprovals.set(request, photoRequest);
      const approval = await observeUntilAbort(
        deferEvidenceAdapter(signal, () => options.photoInput!.consent.authorize(photoRequest)),
        signal,
      );
      if (approval.kind === 'cancelled') {
        canceled(context, 'not_started');
        return;
      }
      if (approval.kind !== 'value' || approval.value !== 'authorized')
        return { status: 'consent_required' };
      try {
        if (before !== JSON.stringify({ request, evidence: context.currentEvidence }))
          return { status: 'consent_required' };
      } catch {
        return { status: 'consent_required' };
      }
      if (!(await ensureCurrent('not_started'))) return;
    }
    // A source fence is required even when private preview text is deliberately withheld.
    if (context.beforeTaskStream) {
      let snapshot: string;
      try {
        snapshot = JSON.stringify({ request, evidence: context.currentEvidence });
      } catch {
        stop(context, 'The conversation stream could not be prepared safely.', 'stale_evidence');
        return;
      }
      // A failed local fence must stop before provider dispatch; never expose the callback error.
      const prepared = await observeUntilAbort(
        deferEvidenceAdapter(signal, () =>
          context.beforeTaskStream!({ request, evidence: context.currentEvidence }, signal),
        ),
        signal,
      );
      if (prepared.kind === 'cancelled') canceled(context, 'not_started');
      else if (prepared.kind !== 'value')
        stop(context, 'The conversation stream could not be prepared safely.', 'stale_evidence');
      if (prepared.kind !== 'value') return;
      try {
        if (snapshot !== JSON.stringify({ request, evidence: context.currentEvidence })) {
          stop(
            context,
            'The conversation stream input changed during preparation.',
            'stale_evidence',
          );
          return;
        }
      } catch {
        stop(context, 'The conversation stream could not be prepared safely.', 'stale_evidence');
        return;
      }
      if (!(await ensureCurrent('not_started'))) return;
    }
    return 'ready';
  };
  const outcome = await journaledModelCall(
    context,
    initialRequest,
    consent,
    reportObserver(options, onTextEvent),
    prepare,
    () => ensureCurrent('underlying_call_unconfirmed'),
    decideVerifiedReplay,
  );
  if (staleAfterConsent || context.outcome || !outcome) return;
  if (outcome.status !== 'response') return outcome;
  if (!(await ensureCurrent('underlying_call_unconfirmed'))) return;
  if (outcome.confirmAuthorization && !outcome.confirmAuthorization())
    return { status: 'consent_required' };
  return outcome;
}
