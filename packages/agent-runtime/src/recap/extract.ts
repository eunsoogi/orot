import { RecapInputSchema, RecapResultSchema } from '@orot/domain';
import type { RecapInput, RecapQuestionResult, RecapResult } from '@orot/domain';
import type { LanguageModelProvider, ProviderErrorCode } from '@orot/model-runtime';
import type {
  EvidenceSearchTool,
  ExecutionConsentPort,
  MultiAgentExecutionIdentity,
} from '../multiAgent/contracts';
import { conversationToolDefinitionsForProvider } from '../multiAgent/guidedSchema';
import { recapToolTurn, type RecapToolTurn } from './toolTurn';
import { recapChunkRequest } from './chunkRequest';
import { v4 as createUuid } from '@langchain/core/utils/uuid';
import { recapDispatch } from './recapDispatch';
import { recapReadAuthority } from './recapReadAuthority';
import { createWorkflowRunControl } from '../multiAgent/workflowRunControl';
import { recapChunks, RecapChunkBudgetError } from './chunks';
import { mergeRecapQuestions, validateRecapChunk } from './validation';
import { recapUnits, recapUnitChunks, type RecapUnit } from './units';
import { validateReferenceChunk } from './referenceValidation';

type RecapFailureStatus =
  | 'invalid_input'
  | 'invalid_output'
  | 'stale_source'
  | 'cancelled'
  | 'consent_required'
  | 'budget_exceeded'
  | 'no_questions';
export type RecapExtractionOutcome =
  | { status: 'result'; value: RecapResult }
  | { status: RecapFailureStatus }
  | { status: 'unavailable'; errorCode: ProviderErrorCode };

export interface RecapExtractionOptions {
  input: RecapInput;
  provider: LanguageModelProvider;
  execution: MultiAgentExecutionIdentity;
  consent: ExecutionConsentPort;
  /** Legacy caller supplies the whole-source guard. Current hosts read the
   * authoritative snapshot to independently retain unchanged questions. */
  isCurrent: (snapshot: RecapInput) => Promise<boolean>;
  readCurrentInput?: () => Promise<RecapInput | null>;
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
  const { signal, provider, execution, evidenceMode } = options;
  if (signal.aborted) return { status: 'cancelled' };
  const unbounded = execution.budget.executionLimits === 'unbounded';
  let input: RecapInput;
  let chunks: ReturnType<typeof recapChunks> = [];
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
    )
      return { status: 'invalid_input' };
    if (!input.questions.length) return { status: 'no_questions' };
    if (evidenceMode === 'references') {
      allUnits = recapUnits(input, unbounded);
      unitChunks = recapUnitChunks(allUnits);
      if (!unbounded && unitChunks.length > 64) return { status: 'budget_exceeded' };
    } else chunks = recapChunks(input, unbounded);
  } catch (error) {
    return {
      status: error instanceof RecapChunkBudgetError ? 'budget_exceeded' : 'invalid_input',
    };
  }
  const chunkCount = evidenceMode === 'references' ? unitChunks.length : chunks.length;
  if (
    !unbounded &&
    (!Number.isInteger(execution.budget.maxModelCalls) ||
      chunkCount > execution.budget.maxModelCalls)
  )
    return { status: 'budget_exceeded' };
  const source = recapReadAuthority(options, input);
  const current = source.current;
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
  const counter = { modelCalls: 0 };
  // A short, per-extraction nonce binds each response to the snapshot held locally.
  let requestRunId = evidenceMode === 'references' ? createUuid() : '';
  for (let chunkIndex = 0; chunkIndex < chunkCount;) {
    if (!(await current())) return { status: signal.aborted ? 'cancelled' : 'stale_source' };
    if (!source.questions.length) return { status: 'no_questions' };
    const chunkInput = { ...input, questions: source.questions };
    questions = questions.filter((question) =>
      source.questions.some((item) => item.id === question.questionId),
    );
    const sameQuestions = () => source.questions.length === chunkInput.questions.length;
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
          : execution.budget.maxModelCalls - counter.modelCalls - remainingChunks,
    });
    const request = recapChunkRequest({
      input: chunkInput,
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
    const dispatch = recapDispatch({
      options,
      current,
      sameQuestions,
      remainingChunks,
      counter,
    });
    let response = await dispatch(turn.offer(request));
    // Run each tool call and continue with its result. A declined read ends
    // the step here: nothing more is sent and no recap is returned.
    let reframe = false;
    for (;;) {
      if (signal.aborted) return { status: 'cancelled' };
      if (response.status === 'reframe') {
        if (evidenceMode === 'references') requestRunId = createUuid();
        reframe = true;
        break;
      }
      // Keep the legacy caller's established whole-snapshot guard. The
      // current owner must not reinterpret an actual denial as a correction.
      if (!options.readCurrentInput && !(await current()))
        return { status: signal.aborted ? 'cancelled' : 'stale_source' };
      if (response.status !== 'response')
        return response.status === 'cancelled' ? { status: 'cancelled' } : response;
      if (options.readCurrentInput && !(await current()))
        return { status: signal.aborted ? 'cancelled' : 'stale_source' };
      if (!source.questions.length) return { status: 'no_questions' };
      if (!response.response.toolCalls.length) break;
      if (!sameQuestions()) {
        if (evidenceMode === 'references') requestRunId = createUuid();
        reframe = true;
        break;
      }
      const next = await turn.run(request, response.response);
      if (next.status !== 'continue') return next;
      if (signal.aborted) return { status: 'cancelled' };
      if (!(await current())) return { status: signal.aborted ? 'cancelled' : 'stale_source' };
      response = await dispatch(next.request);
    }
    if (reframe || response.status === 'reframe') continue;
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
              chunkInput,
              unitChunk,
              chunkIndex,
              questions,
              allUnits,
              requestRef,
            )
          : validateRecapChunk(wire, chunkInput, chunk, chunkIndex, questions),
      ).filter((question) => source.questions.some((item) => item.id === question.questionId));
    } catch {
      return { status: 'invalid_output' };
    }
    chunkIndex++;
  }
  if (!source.questions.length) return { status: 'no_questions' };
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
      preparedQuestions: source.questions.map(({ id, questionText, revision }) => ({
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
