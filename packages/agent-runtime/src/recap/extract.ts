import { isExecutionConsentCurrent } from '../multiAgent/consentCurrentness';
import { RecapInputSchema, RecapResultSchema } from '@orot/domain';
import type { RecapInput, RecapQuestionResult, RecapResult } from '@orot/domain';
import type {
  LanguageModelProvider,
  LanguageModelRequest,
  ProviderErrorCode,
} from '@orot/model-runtime';
import type {
  EvidenceSearchTool,
  ExecutionConsentPort,
  MultiAgentExecutionIdentity,
} from '../multiAgent/contracts';
import { conversationToolDefinitionsForProvider } from '../multiAgent/guidedSchema';
import { recapToolTurn, type RecapToolTurn } from './toolTurn';
import { recapChunkRequest } from './chunkRequest';
import { v4 as createUuid } from '@langchain/core/utils/uuid';
import { callModel, observeUntilAbort, type ModelCallOutcome } from '../multiAgent/modelCall';
import { isRepeatableCutReply, limitReplyOutput } from '../multiAgent/replyOutputLimit';
import { createWorkflowRunControl } from '../multiAgent/workflowRunControl';
import { recapChunks, RecapChunkBudgetError } from './chunks';
import { mergeRecapQuestions, validateRecapChunk } from './validation';
import { recapUnits, recapUnitChunks, type RecapUnit } from './units';
import { validateReferenceChunk } from './referenceValidation';

export type RecapExtractionOutcome =
  | { status: 'result'; value: RecapResult }
  | {
      status:
        | 'invalid_input'
        | 'invalid_output'
        | 'stale_source'
        | 'cancelled'
        | 'consent_required'
        | 'budget_exceeded'
        | 'no_questions';
    }
  | { status: 'unavailable'; errorCode: ProviderErrorCode };

export interface RecapExtractionOptions {
  input: RecapInput;
  provider: LanguageModelProvider;
  execution: MultiAgentExecutionIdentity;
  consent: ExecutionConsentPort;
  /** Must compare source existence, visit association, question text/IDs and all current transcript revisions. */
  isCurrent: (snapshot: RecapInput) => Promise<boolean>;
  signal: AbortSignal;
  evidenceMode?: 'references';
  /** The shared tools the caller's builder offered this step (#3968). A tool
   * result can help read the transcript; every answer still quotes the chunk. */
  tools?: readonly EvidenceSearchTool[];
  /** Offered tools this step cannot run; a call gets the declared result. */
  declaredResultTools?: readonly import('../multiAgent/declaredResultTools').DeclaredResultTool[];
}

/** Consent is for exact outbound data only. Validated uncertainty is returned for automatic saving, without content approval. */
export async function extractTranscriptRecap(
  options: RecapExtractionOptions,
): Promise<RecapExtractionOutcome> {
  // A recap can end before it answers a tool call, and its caller keeps the signal. The end
  // of this run releases that native call, as at the end of a workflow.
  const run = createWorkflowRunControl(options.signal, null);
  try {
    return await extract({ ...options, signal: run.signal });
  } finally {
    run.dispose();
  }
}

async function extract(options: RecapExtractionOptions): Promise<RecapExtractionOutcome> {
  const { signal, provider, execution } = options;
  if (signal.aborted) return { status: 'cancelled' };
  let input: RecapInput;
  let chunks: ReturnType<typeof recapChunks>;
  let allUnits: RecapUnit[] = [];
  let unitChunks: RecapUnit[][] = [];
  try {
    input = RecapInputSchema.parse(options.input);
    const scope = execution.allowedScope;
    if (
      execution.providerId !== provider.id ||
      !execution.modelId.trim() ||
      scope.sourceKinds.length !== 1 ||
      scope.sourceKinds[0] !== 'personal_record' ||
      scope.sourceIds?.length !== 1 ||
      scope.sourceIds[0] !== input.recordingSourceId
    ) {
      return { status: 'invalid_input' };
    }
    if (!input.questions.length) return { status: 'no_questions' };
    if (options.evidenceMode === 'references') {
      allUnits = recapUnits(input, execution.budget.executionLimits === 'unbounded');
      unitChunks = recapUnitChunks(allUnits);
      if (execution.budget.executionLimits !== 'unbounded' && unitChunks.length > 64)
        return { status: 'budget_exceeded' };
      chunks = [];
    } else chunks = recapChunks(input, execution.budget.executionLimits === 'unbounded');
  } catch (error) {
    return { status: error instanceof RecapChunkBudgetError ? 'budget_exceeded' : 'invalid_input' };
  }
  if (
    execution.budget.executionLimits !== 'unbounded' &&
    (!Number.isInteger(execution.budget.maxModelCalls) ||
      (options.evidenceMode === 'references' ? unitChunks.length : chunks.length) >
        execution.budget.maxModelCalls)
  ) {
    return { status: 'budget_exceeded' };
  }
  const current = async () => {
    const observed = await observeUntilAbort(
      Promise.resolve().then(() => options.isCurrent(input)),
      signal,
    );
    return observed.kind === 'value' && observed.value;
  };
  let questions: RecapQuestionResult[] = [];
  const offered = options.tools ?? [];
  const { declaredResultTools = [] } = options;
  // Only a model that calls tools natively receives them. The definitions are
  // the shared ones, converted the same way as in every workflow request.
  const toolDefinitions =
    provider.capabilities.toolCalling === true
      ? conversationToolDefinitionsForProvider(
          [...offered, ...declaredResultTools],
          provider.capabilities,
        )
      : [];
  let modelCalls = 0;
  // A short, per-extraction nonce binds each response to the snapshot held locally.
  const requestRunId = options.evidenceMode === 'references' ? createUuid() : '';
  const chunkCount = options.evidenceMode === 'references' ? unitChunks.length : chunks.length;
  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
    if (!(await current())) return { status: signal.aborted ? 'cancelled' : 'stale_source' };
    const chunk = chunks[chunkIndex];
    const unitChunk = unitChunks[chunkIndex];
    const requestRef = `${requestRunId}:${chunkIndex}`;
    // A continuation needs one more model call; a bounded run offers tools
    // only while that call and every later chunk still fit its budget.
    const remainingChunks = chunkCount - chunkIndex - 1;
    const turn: RecapToolTurn = recapToolTurn({
      tools: offered,
      declaredResultTools,
      definitions: toolDefinitions,
      execution,
      chunkIndex,
      signal,
      callsLeft: () =>
        execution.budget.executionLimits === 'unbounded'
          ? Infinity
          : execution.budget.maxModelCalls - modelCalls - remainingChunks,
    });
    const request = recapChunkRequest({
      input,
      provider,
      execution,
      evidenceMode: options.evidenceMode,
      chunkIndex,
      chunk,
      unitChunk,
      allUnits,
      requestRef,
      questions,
    });
    const dispatch = async (
      wire: LanguageModelRequest,
      repeated?: true,
    ): Promise<ModelCallOutcome> => {
      modelCalls += 1;
      const outcome = await callModel(
        // A recap is a report. Only the request that is sent again carries the mark.
        limitReplyOutput(provider, { repeated }),
        wire,
        execution,
        {
          subscribeAuthorizationInvalidation: (outbound, listener) =>
            options.consent.subscribeAuthorizationInvalidation?.(outbound, listener) ?? (() => {}),
          isAuthorizationCurrent: (outbound) =>
            isExecutionConsentCurrent(options.consent, outbound),
          authorize: async (outbound) => {
            const authorized = await options.consent.authorize(outbound);
            // A long consent interaction must not send a deleted/corrected source after approval.
            return authorized === 'authorized' && (await current())
              ? 'authorized'
              : 'renewal_required';
          },
        },
        signal,
      );
      const { executionLimits, maxModelCalls } = execution.budget;
      const fits = executionLimits === 'unbounded' || modelCalls + remainingChunks < maxModelCalls;
      const again = isRepeatableCutReply(outcome) && !repeated && fits && !signal.aborted;
      return again ? dispatch(wire, true) : outcome;
    };
    let response = await dispatch(turn.offer(request));
    // Run each tool call and continue with its result. A declined read ends
    // the step here: nothing more is sent and no recap is returned.
    for (;;) {
      if (signal.aborted) return { status: 'cancelled' };
      if (!(await current())) return { status: signal.aborted ? 'cancelled' : 'stale_source' };
      if (response.status !== 'response')
        return response.status === 'cancelled' ? { status: 'cancelled' } : response;
      if (!response.response.toolCalls.length) break;
      const next = await turn.run(request, response.response);
      if (next.status !== 'continue') return next;
      if (signal.aborted) return { status: 'cancelled' };
      if (!(await current())) return { status: signal.aborted ? 'cancelled' : 'stale_source' };
      response = await dispatch(next.request);
    }
    try {
      if (response.response.finishReason !== 'complete' || response.response.toolCalls.length) {
        return { status: 'invalid_output' };
      }
      const wire = response.response.structuredOutput ?? JSON.parse(response.response.text);
      questions = mergeRecapQuestions(
        questions,
        options.evidenceMode === 'references'
          ? validateReferenceChunk(
              wire,
              input,
              unitChunk,
              chunkIndex,
              questions,
              allUnits,
              requestRef,
            )
          : validateRecapChunk(wire, input, chunk, chunkIndex, questions),
      );
    } catch {
      return { status: 'invalid_output' };
    }
  }
  return {
    status: 'result',
    value: RecapResultSchema.parse({
      recordingSourceId: input.recordingSourceId,
      appointmentId: input.appointmentId,
      binding: input.binding,
      providerId: execution.providerId,
      modelId: execution.modelId,
      promptVersion: 'transcript-recap-v1',
      chunkCount,
      preparedQuestions: input.questions.map(({ id, questionText, revision }) => ({
        id,
        questionText,
        revision,
      })),
      sources: input.segments.map((segment) => ({
        segmentId: segment.id,
        transcriptId: segment.transcriptId,
        revision: segment.revision,
        audioRange: segment.audioRange,
      })),
      questions,
    }),
  };
}
