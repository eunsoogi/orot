import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import {
  declaredResultTurn,
  type EvidenceItem,
  type EvidenceReference,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import type {
  JsonObject,
  JsonValue,
  MediaToolTurnStep,
  ToolCall,
  ToolCallResult,
  ToolDefinition,
} from '@orot/model-runtime';
import { materialUnitWord } from './materialWords';
import { readableSourceTime } from './readablePromptRows';
import type { ConversationMediaTools } from './conversationMediaToolSource';

export type {
  ConversationMediaToolSource,
  ConversationMediaTools,
} from './conversationMediaToolSource';

/** Provider-neutral definitions of the offered tools, in offer order. */
export function mediaToolDefinitions(
  tools: readonly Pick<
    EvidenceSearchTool,
    'id' | 'description' | 'inputSchema' | 'nativeToolInputSchema'
  >[],
): ToolDefinition[] {
  return tools.map(tool => ({
    name: tool.id,
    description: tool.description,
    inputSchema: tool.nativeToolInputSchema ?? tool.inputSchema,
  }));
}

export type ConversationMediaToolOutcome =
  | {
      readonly status: 'answer';
      readonly mediaSources?: import('./conversationMediaToolSource').MediaSources;
      readonly mediaConsentCurrent?: () => boolean;
      readonly text: string;
      readonly citations: readonly EvidenceReference[];
    }
  | { readonly status: 'cancelled' | 'unavailable' };

/** A provider that keeps reading without answering ends the turn. A declared
 * result reads nothing; the shared rule for them ends in a final step. */
const MAX_TOOL_ROUNDS = 8;

const declined = Object.freeze({ status: 'declined' }) as JsonValue;
const invalid = Object.freeze({ status: 'invalid_input' }) as JsonValue;

function modelResult(items: readonly EvidenceItem[], truncated: boolean) {
  return {
    status: 'ok',
    // Only the excerpt and its dates; locators and source IDs stay local.
    items: items.map(item => ({
      evidenceId: item.evidenceId,
      content: item.content,
      effectiveTime: readableSourceTime(item.effectiveTime),
      ...(item.unit ? { unit: materialUnitWord(item.unit) } : {}),
    })),
    truncated,
  } as JsonValue;
}

/**
 * Runs one photo or file turn that can call tools. `start` sends the original
 * once; later rounds pass only tool results, so the original never travels
 * again. Every tool result is checked against the typed turn's existing
 * consent for this recipient and data kind before it is sent; without it the
 * tool returns its declined result. Model arguments never set the scope: the
 * host's allowed scope bounds every read. Any loss of ownership, Settings
 * grant or selected model ends the turn without an answer.
 */
export async function runConversationMediaToolTurn(input: {
  readonly media: ConversationMediaTools;
  readonly start: (
    tools: readonly ToolDefinition[],
  ) => Promise<MediaToolTurnStep | null>;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}): Promise<ConversationMediaToolOutcome> {
  const { media, signal } = input;
  // Keep the exact authorized request objects across batches and through save.
  const witnesses: (() => boolean)[] = [];
  const mediaConsentCurrent = () => {
    try {
      return witnesses.every(check => check());
    } catch {
      return false;
    }
  };
  const current = () => {
    try {
      return !signal.aborted && input.isCurrent() && mediaConsentCurrent();
    } catch {
      return false;
    }
  };
  const { execution, declaredResultTools = [] } = media;
  const byId = new Map(media.tools.map(tool => [tool.id, tool] as const));
  const cited = new Map<string, EvidenceReference>();
  const declaredResults = declaredResultTurn();
  const declaredIds = new Set(declaredResultTools.map(({ id }) => id));

  const authorized = async (
    tool: EvidenceSearchTool,
    call: ToolCall,
    result: JsonValue,
  ) => {
    const request = {
      operationRunId: execution.operationRunId,
      providerId: execution.providerId,
      modelId: execution.modelId,
      recipient: execution.recipient,
      remoteProcessing: execution.remoteProcessing,
      consentScope: execution.consentScope,
      allowedScope: { sourceKinds: [tool.sourceKind] },
      payload: {
        messages: [{ role: 'tool' as const, toolCallId: call.id, result }],
      },
      signal,
    };
    try {
      const decision = await media.consent.authorize(request);
      if (decision !== 'authorized') return false;
      if (execution.remoteProcessing && !media.consent.isAuthorizationCurrent)
        return false;
      witnesses.push(
        () =>
          media.consent.isAuthorizationCurrent?.(request) ??
          !execution.remoteProcessing,
      );
      return current();
    } catch {
      return false;
    }
  };

  const runCall = async (
    call: ToolCall,
    index: number,
    round: number,
  ): Promise<ToolCallResult> => {
    const declared = declaredResultTools.find(({ id }) => id === call.name);
    // The declared result alone: nothing is read, so nothing needs a grant.
    if (declared) {
      const result = declaredResults.answer(call, declared.result, [
        ...byId.keys(),
      ]);
      return { toolCallId: call.id, result };
    }
    const tool = byId.get(call.name);
    // A tool the request was not offered never runs, whatever asked for it.
    if (!tool) return { toolCallId: call.id, result: declined };
    const parsed = tool.parseInput(call.arguments as unknown);
    if (!parsed) return { toolCallId: call.id, result: invalid };
    const request = {
      ...(execution.budget.executionLimits
        ? { executionLimits: execution.budget.executionLimits }
        : {}),
      operationRunId: execution.operationRunId,
      operationKey: `media-tool:${round}:${index}`,
      input: parsed as JsonObject,
      allowedScope: execution.allowedScope,
      resultLimit: execution.budget.maxEvidenceItems,
      maxPayloadBytes: execution.budget.maxPayloadBytes,
      signal,
    };
    let outcome;
    if (tool.prepareAuthorizedSearch) {
      const prepared = await tool.prepareAuthorizedSearch(request);
      if (prepared.status !== 'authorized')
        return { toolCallId: call.id, result: declined };
      outcome = await prepared.dispatch();
    } else outcome = await tool.search(request);
    if (!current()) return { toolCallId: call.id, result: declined };
    if ('status' in outcome) return { toolCallId: call.id, result: declined };
    const result = modelResult(
      outcome.items,
      outcome.coverage.some(coverage => coverage.truncated),
    );
    if (!(await authorized(tool, call, result)))
      return { toolCallId: call.id, result: declined };
    for (const item of outcome.items)
      if (!cited.has(item.evidenceId))
        cited.set(item.evidenceId, referenceOnly(item));
    return { toolCallId: call.id, result };
  };

  try {
    if (!current()) return { status: 'cancelled' };
    let step = await input.start(
      mediaToolDefinitions([...media.tools, ...declaredResultTools]),
    );
    let reads = 0;
    for (let round = 0; ; round += 1) {
      if (!current()) return { status: 'cancelled' };
      if (!step) return { status: 'unavailable' };
      if (step.kind === 'answer') {
        const text = step.text.trim();
        if (!text) return { status: 'unavailable' };
        const citations = [...cited.values()];
        if (!(await media.revalidateEvidence(citations, signal)))
          return current()
            ? { status: 'unavailable' }
            : { status: 'cancelled' };
        const mediaSources = citations.length
          ? await media.capture(citations, signal)
          : undefined;
        if (!current()) return { status: 'cancelled' };
        return {
          ...(mediaSources && { mediaSources }),
          status: 'answer',
          text,
          citations,
          ...(witnesses.length && { mediaConsentCurrent }),
        };
      }
      if (
        declaredResults.settled() ||
        reads >= MAX_TOOL_ROUNDS ||
        !step.calls.length
      )
        return { status: 'unavailable' };
      const results: ToolCallResult[] = [];
      // One call at a time keeps the consent decision next to its read.
      for (const [index, call] of step.calls.entries()) {
        results.push(await runCall(call, index, round));
        if (!current()) return { status: 'cancelled' };
      }
      if (step.calls.some(({ name }) => !declaredIds.has(name))) reads += 1;
      step = await step.continue(results, {
        signal,
        isCurrent: current,
        ...(declaredResults.settled() && { withoutTools: true }),
      });
    }
  } catch {
    return current() ? { status: 'unavailable' } : { status: 'cancelled' };
  }
}
