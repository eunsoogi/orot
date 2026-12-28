import type {
  JsonObject,
  LanguageModelMessage,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolDefinition,
} from '@orot/model-runtime';
import type {
  EvidenceSearchOutcome,
  EvidenceSearchTool,
  MultiAgentExecutionIdentity,
} from '../multiAgent/contracts';
import { validateEvidenceBatch } from '../multiAgent/evidence';
import type { DeclaredResultTool } from '../multiAgent/declaredResultTools';
import { declaredResultTurn } from '../multiAgent/declaredResultTurn';

export type RecapToolStep =
  | { readonly status: 'continue'; readonly request: LanguageModelRequest }
  | { readonly status: 'invalid_output' | 'consent_required' | 'cancelled' };

export interface RecapToolTurn {
  /** The chunk's first request, with the tools when a continuation still fits. */
  offer(request: LanguageModelRequest): LanguageModelRequest;
  /** Run the one requested tool and build the continuation request. */
  run(request: LanguageModelRequest, response: LanguageModelResponse): Promise<RecapToolStep>;
}

/**
 * The tool exchange of one recap chunk. A tool result only helps the model
 * read the transcript: the model sees excerpt text without IDs, and every
 * answer is still validated against this chunk's exact transcript text.
 */
export function recapToolTurn(input: {
  readonly tools: readonly EvidenceSearchTool[];
  readonly declaredResultTools?: readonly DeclaredResultTool[];
  readonly definitions: readonly ToolDefinition[];
  readonly execution: MultiAgentExecutionIdentity;
  readonly chunkIndex: number;
  readonly signal: AbortSignal;
  /** Model calls the run may still make for this chunk. */
  readonly callsLeft: () => number;
}): RecapToolTurn {
  const { execution, signal } = input;
  const exchange: LanguageModelMessage[] = [];
  const declaredResults = declaredResultTurn();
  let toolCalls = 0;
  let offered = false;
  // This call and its continuation must both fit.
  const available = () =>
    input.definitions.length > 0 &&
    !declaredResults.settled() &&
    toolCalls < execution.budget.maxToolCalls &&
    input.callsLeft() >= 2;
  const withTools = (request: LanguageModelRequest): LanguageModelRequest => {
    offered = available();
    return offered ? { ...request, tools: input.definitions } : request;
  };
  const answer = (
    request: LanguageModelRequest,
    call: LanguageModelResponse['toolCalls'][number],
    result: JsonObject,
  ): RecapToolStep => {
    exchange.push(
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', toolCallId: call.id, result },
    );
    const base: LanguageModelRequest = {
      ...request,
      messages: [...request.messages, ...exchange],
    };
    delete (base as { tools?: unknown }).tools;
    return { status: 'continue', request: withTools(base) };
  };
  return {
    offer: withTools,
    async run(request, response) {
      const call = response.toolCalls[0];
      const tool = call && input.tools.find((candidate) => candidate.id === call.name);
      const declared = input.declaredResultTools?.find(({ id }) => id === call?.name);
      if (
        !offered ||
        response.finishReason !== 'tool_calls' ||
        response.toolCalls.length !== 1 ||
        !call?.id ||
        !(tool ?? declared) ||
        !input.definitions.some((definition) => definition.name === call.name) ||
        exchange.some((message) => message.role === 'tool' && message.toolCallId === call.id)
      )
        return { status: 'invalid_output' };
      if (!tool) {
        // The declared result alone: nothing is read, and no parser checked
        // these arguments, so they are not sent back.
        const usable = input.tools.map(({ id }) => id);
        const result = declaredResults.answer(call, declared!.result, usable);
        return answer(request, { ...call, arguments: {} }, result);
      }
      let parsed: JsonObject | undefined;
      try {
        parsed = tool.parseInput(call.arguments);
      } catch {
        parsed = undefined;
      }
      if (!parsed) return { status: 'invalid_output' };
      toolCalls += 1;
      let outcome: EvidenceSearchOutcome | 'unavailable';
      try {
        outcome = await tool.search({
          operationRunId: execution.operationRunId,
          operationKey: `recap-tool:${input.chunkIndex}:${toolCalls}`,
          input: parsed,
          allowedScope: execution.allowedScope,
          resultLimit: execution.budget.maxEvidenceItems,
          maxPayloadBytes: execution.budget.maxPayloadBytes,
          signal,
          ...(execution.budget.executionLimits === 'unbounded'
            ? { executionLimits: 'unbounded' as const }
            : {}),
        });
      } catch {
        if (signal.aborted) return { status: 'cancelled' };
        // As in every workflow: a failed local read is a named gap, not content.
        if (tool.execution !== 'local_read_only') return { status: 'invalid_output' };
        outcome = 'unavailable';
      }
      if (signal.aborted) return { status: 'cancelled' };
      // A read the step's consent or scope does not cover returns its declined
      // result. Nothing more is sent for this recap.
      if (outcome !== 'unavailable' && 'status' in outcome) return { status: 'consent_required' };
      if (
        outcome !== 'unavailable' &&
        (validateEvidenceBatch(outcome, execution.allowedScope, execution.budget) ||
          outcome.items.some((item) => item.sourceKind !== tool.sourceKind))
      )
        return { status: 'invalid_output' };
      const result: JsonObject =
        outcome === 'unavailable' ||
        outcome.coverage.some((coverage) => coverage.unavailable === true)
          ? { unavailable: true, excerpts: [] }
          : {
              excerpts: outcome.items.map((item) => item.content),
              truncated: outcome.coverage.some((coverage) => coverage.truncated),
            };
      return answer(request, { ...call, arguments: parsed }, result);
    },
  };
}
