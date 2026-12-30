import { reframeConversationHistory } from './conversationHistorySizing';
import { missingNativeEvidenceKind } from './nativeEvidenceRequirements';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { ANALYSIS_RESPONSE_RESERVE, estimatedRequestInputTokens } from './analysisContextBudget';
import { NATIVE_ENVELOPE_RESERVE, nativeTokenMeter } from './nativeContextTokens';
import { planConversationRequestSize } from './conversationRequestSizing';
import { readSessionContextForRequest, withSessionContextText } from './sessionContext';
import { conversationSizeFinalInstruction } from './nativeToolMessages';
import { authorizeWithSessionContext } from './sessionContext';
import type { ExecutionConsentPort } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowOperationIdentity } from './workflowOperationJournal';
import { canonicalJson } from './protocol';
import { bindCurrentModelSteering } from './bindCurrentModelSteering';
import type { WorkflowOperationJournal } from './workflowOperationJournal';

/** The final-step message follows the original request. Previously admitted tool
 * calls and results remain intact, but no declarations enter the new wire. */
function finalRequest(request: LanguageModelRequest): LanguageModelRequest {
  const closed = {
    ...request,
    messages: [
      ...request.messages,
      { role: 'user' as const, content: conversationSizeFinalInstruction },
    ],
  };
  Reflect.deleteProperty(closed, 'tools');
  Reflect.deleteProperty(closed, 'toolChoice');
  return closed;
}

function selectedWindow<TResult>(context: RuntimeContext<TResult>) {
  const { options } = context;
  const windows = [
    options.conversationWindowTokens,
    options.provider.capabilities.contextWindowTokens,
  ].filter((value): value is number => value !== undefined);
  return windows.length && windows.every((value) => Number.isSafeInteger(value) && value > 0)
    ? Math.min(...windows)
    : undefined;
}

/** Plan on the actual refreshed offer and exact bound steering request. Session
 * context is added for token counting only; its protected text is never stored
 * with the graph or operation identity. Source/recipient reproof remains in
 * the original dispatch owner. */
export async function planConversationWire<TResult>(
  context: RuntimeContext<TResult>,
  request: LanguageModelRequest,
  identity?: Pick<WorkflowOperationIdentity, 'operationId' | 'evidenceReferences'> & {
    readonly baseRequest?: LanguageModelRequest;
  },
): Promise<{ request: LanguageModelRequest; session?: { readonly text: string | undefined } }> {
  const { options } = context;
  const window = selectedWindow(context);
  if (!options.conversationReply || context.modelCallPurpose || context.correctingNativeRead)
    return { request };
  const task = context.activeConversationTask;
  const closed =
    options.conversationReply &&
    context.completedConversationRead &&
    request.tools?.length &&
    request.toolChoice !== 'required' &&
    !missingNativeEvidenceKind(context)
      ? finalRequest(request)
      : undefined;
  // A ready interrupted operation is allowed only in its exact previously
  // prepared form. A disappearing transient session block must not cause
  // reconstructed sizing to invalidate the otherwise identical bound request.
  const readRecorded =
    options.operationJournal?.loadRecordedInput ?? options.operationJournal?.loadPrepared;
  const prior = identity && readRecorded ? await readRecorded(identity.operationId) : undefined;
  // An unknown current capacity never creates a new size plan, but it must not
  // discard a previously prepared, exactly reconstructed final request.
  if (!prior && window === undefined) return { request };
  const session = await readSessionContextForRequest(context);
  if (identity && prior) {
    if (
      prior.operationId === identity.operationId &&
      !prior.purpose &&
      canonicalJson(prior.evidenceReferences) === canonicalJson(identity.evidenceReferences)
    ) {
      const same = (candidate: LanguageModelRequest) =>
        prior.input === canonicalJson({ request: candidate, execution: options.execution });
      if (same(request)) {
        if (task) task.historySettled = true;
        return { request, session };
      }
      if (closed && same(closed)) {
        context.finalizeForConversationSize = true;
        if (task) task.historySettled = true;
        return { request: closed, session };
      }
    }
    return { request, session };
  }
  if (window === undefined) return { request, session };
  const owner = options.conversationHistorySizing;
  // An open conversation guards its own window and starts smaller when it is full.
  // A count would only drop it, so the declared share of history decides alone.
  if (options.provider.continuesConversation?.() && (await owner?.withinTurnRoom?.())) {
    if (task) task.historySettled = true;
    return { request, session };
  }
  let candidate: Awaited<ReturnType<NonNullable<typeof owner>['prepare']>> | undefined;
  let candidateBase: LanguageModelRequest | undefined;
  const reframe = async (history: import('@orot/model-runtime').JsonValue) => {
    if (!task) return;
    const base = await task.build(history);
    if (!base) return;
    const framed = reframeConversationHistory(task.base, request, base, task.historyEnvelope);
    return framed && { request: framed, base };
  };
  const meter = nativeTokenMeter(options.provider);
  // Candidate summary publication and final sizing use the same exact measured
  // wire; keep successful totals only for this operation, not a checkpoint.
  const counts = new Map<string, number>();
  const count = async (wire: LanguageModelRequest) => {
    const withSession = session.text ? withSessionContextText(wire, session.text) : wire;
    const key = canonicalJson(withSession);
    const known = counts.get(key);
    if (known !== undefined) return known;
    try {
      const tokens = meter
        ? await meter.requestTokens(withSession)
        : estimatedRequestInputTokens(withSession);
      if (Number.isSafeInteger(tokens) && tokens >= 0) counts.set(key, tokens);
      return tokens;
    } catch {
      return undefined;
    }
  };

  const result = await planConversationRequestSize({
    request,
    window,
    count,
    ...(owner && task && !task.historySettled
      ? {
          compaction: {
            withinTurnRoom: owner.withinTurnRoom,
            async minimum() {
              const minimum = await owner.minimum();
              return minimum === undefined ? undefined : (await reframe(minimum))?.request;
            },
            async prepare(room: number) {
              candidate = await owner.prepare(
                room,
                async (history) => {
                  const framed = await reframe(history);
                  if (!framed) return false;
                  const measured = await count(framed.request);
                  return (
                    measured !== undefined &&
                    measured + ANALYSIS_RESPONSE_RESERVE + NATIVE_ENVELOPE_RESERVE <= window
                  );
                },
                !context.completedConversationRead ? true : undefined,
              );
              if (!candidate) return;
              const framed = await reframe(candidate.context);
              candidateBase = framed?.base;
              return framed?.request;
            },
          },
        }
      : {}),
    ...(closed ? { finalAnswer: () => closed } : {}),
  });
  if (result.kind === 'compacted' && owner && task && candidate && candidateBase) {
    // Preserve the exact steering binding before any journal request identity
    // is claimed; the selected history and the runtime validator then advance together.
    if (identity?.baseRequest && canonicalJson(identity.baseRequest) !== canonicalJson(request)) {
      const steering = options.operationJournal?.steering;
      const afterBase = reframeConversationHistory(
        task.base,
        identity.baseRequest,
        candidateBase,
        task.historyEnvelope,
      );
      if (
        !afterBase ||
        !steering?.reframePrepared ||
        !(await steering.reframePrepared(
          identity.operationId,
          identity.baseRequest,
          request,
          afterBase,
          result.request,
          identity.evidenceReferences,
        ))
      )
        throw new Error('The prepared context is no longer current.');
    }
    await candidate.accept();
    task.accept(candidate.context, candidateBase);
  }
  if (task) task.historySettled = true;
  if (result.kind === 'final') context.finalizeForConversationSize = true;
  return { request: result.request, session };
}

export function conversationWirePlan<TResult>(context: RuntimeContext<TResult>) {
  let session: { readonly text: string | undefined } | undefined;
  async function plan(
    request: LanguageModelRequest,
    identity?: Parameters<typeof planConversationWire>[2],
  ) {
    const selected = await planConversationWire(context, request, identity);
    session = selected.session;
    return selected.request;
  }
  return {
    plan,
    async bind(
      journal: WorkflowOperationJournal,
      operationId: string,
      baseRequest: LanguageModelRequest,
      evidenceReferences: WorkflowOperationIdentity['evidenceReferences'],
    ) {
      const binding = await bindCurrentModelSteering(
        context,
        journal,
        operationId,
        baseRequest,
        evidenceReferences,
      );
      if (!binding || context.signal.aborted) return;
      return {
        ...binding,
        request: await plan(binding.request, { operationId, evidenceReferences, baseRequest }),
      };
    },
    authorize(
      request: LanguageModelRequest,
      consent: ExecutionConsentPort,
      signal: AbortSignal,
      providerOwnedReport: boolean,
    ) {
      return authorizeWithSessionContext(
        context,
        request,
        consent,
        signal,
        providerOwnedReport,
        session,
      );
    },
  };
}
