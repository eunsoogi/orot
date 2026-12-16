import type {
  EvidenceItem,
  EvidenceReference,
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type {
  JsonObject,
  JsonValue,
  MediaToolTurnStep,
  ToolCall,
  ToolCallResult,
  ToolDefinition,
} from '@orot/model-runtime';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import type { ConversationToolContext } from '../../conversationTools/conversationToolContext';
import {
  offerConversationTools,
  type ConversationToolOffer,
} from '../../conversationTools/conversationToolOffer';
import { describeConversationToolRequest } from '../../conversationTools/conversationToolRequest';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { operationRunId } from './featureRunIdentity';
import type { AiFeatureLocalData } from './localData';
import type { requireSelectedAi } from './provider';
import { createResearchInputTracker } from './researchInputTracker';

type Selected = ReturnType<typeof requireSelectedAi>;
type Execution = ReturnType<
  ReturnType<typeof createConversationToolBundle>['prepareExecution']
>;

/** The tools of one photo or file turn and the typed turn's execution
 * identity that authorizes their results for the selected recipient. */
export interface ConversationMediaTools {
  readonly offer: ConversationToolOffer;
  readonly tools: readonly EvidenceSearchTool[];
  readonly execution: Execution['execution'];
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly revalidateEvidence: Execution['revalidateEvidence'];
}

export type ConversationMediaToolSource = (input: {
  readonly selected: Selected;
  readonly signal: AbortSignal;
  /** Whether the selected photo or file port can continue a turn after a
   * tool call without sending the original again. Without it the model
   * counts as unable to call tools for this port only. */
  readonly toolTurns: boolean;
}) => Promise<ConversationMediaTools | null>;

/** The request a photo or file turn describes: a finalized question the user
 * wrote in the composer. Nothing else in the turn adds a fact. */
const mediaTurnObserver: ConversationToolContext = Object.freeze({
  inputOrigin: 'composer',
});

/**
 * A photo or file turn gets its tools from the same bundle, builder and
 * execution options as a typed turn with the same model and consent (#3937,
 * #3970). No tool is defined here. Building the list reads no records; a
 * handler reads only when the model calls it. Search tools stay unoffered:
 * this turn has no consent-checked search plan, so no query leaves the app.
 */
export function createConversationMediaToolSource(deps: {
  readonly loadLocalData: () => Promise<AiFeatureLocalData>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly createOperationRunId?: () => string;
}): ConversationMediaToolSource {
  return async ({ selected, signal, toolTurns }) => {
    // A typed turn can run its read tools for a model without native tool
    // calls; a photo or file port has no such route. Without tool turns the
    // port takes no tools, nothing is read, and its request stays the plain one.
    if (!toolTurns || signal.aborted) return null;
    const data = await deps.loadLocalData();
    if (signal.aborted) return null;
    const bundle = createConversationToolBundle({
      data,
      registry: deps.registry,
      observer: mediaTurnObserver,
      researchInputs: createResearchInputTracker(deps.registry, data),
      publicSearchSucceeded: false,
      selected,
    });
    const offer = offerConversationTools(
      describeConversationToolRequest({
        observer: mediaTurnObserver,
        selected,
        ...bundle.readFacts,
      }),
    );
    const prepared = bundle.prepareExecution({
      selected,
      operationRunId: (deps.createOperationRunId ?? operationRunId)(),
      consent: deps.consent,
    });
    return {
      offer,
      tools: offer.select(prepared.tools),
      execution: prepared.execution,
      consent: prepared.consent,
      revalidateEvidence: prepared.revalidateEvidence,
    };
  };
}

/** Provider-neutral definitions of the offered tools, in offer order. */
export function mediaToolDefinitions(
  tools: readonly EvidenceSearchTool[],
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
      readonly text: string;
      readonly citations: readonly EvidenceReference[];
    }
  | { readonly status: 'cancelled' | 'unavailable' };

/** A provider that keeps calling tools without answering ends the turn. */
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
      effectiveTime: item.effectiveTime,
      ...(item.unit ? { unit: item.unit } : {}),
    })),
    truncated,
  } as JsonValue;
}

/** The citation keeps the reference fields only, never the excerpt. */
function reference(item: EvidenceItem): EvidenceReference {
  return {
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    sourceRevision: item.sourceRevision,
    evidenceId: item.evidenceId,
    evidenceRevision: item.evidenceRevision,
    locator: item.locator,
    effectiveTime: item.effectiveTime,
    ...(item.unit !== undefined ? { unit: item.unit } : {}),
    reviewState: item.reviewState,
  };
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
  const current = () => {
    try {
      return !signal.aborted && input.isCurrent();
    } catch {
      return false;
    }
  };
  const { execution } = media;
  const byId = new Map(media.tools.map(tool => [tool.id, tool] as const));
  const cited = new Map<string, EvidenceReference>();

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
      return (
        decision === 'authorized' &&
        current() &&
        media.consent.isAuthorizationCurrent?.(request) !== false
      );
    } catch {
      return false;
    }
  };

  const runCall = async (
    call: ToolCall,
    index: number,
    round: number,
  ): Promise<ToolCallResult> => {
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
        cited.set(item.evidenceId, reference(item));
    return { toolCallId: call.id, result };
  };

  try {
    if (!current()) return { status: 'cancelled' };
    let step = await input.start(mediaToolDefinitions(media.tools));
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
        if (!current()) return { status: 'cancelled' };
        return { status: 'answer', text, citations };
      }
      if (round >= MAX_TOOL_ROUNDS || !step.calls.length)
        return { status: 'unavailable' };
      const results: ToolCallResult[] = [];
      // One call at a time keeps the consent decision next to its read.
      for (const [index, call] of step.calls.entries()) {
        results.push(await runCall(call, index, round));
        if (!current()) return { status: 'cancelled' };
      }
      step = await step.continue(results, { signal, isCurrent: current });
    }
  } catch {
    return current() ? { status: 'unavailable' } : { status: 'cancelled' };
  }
}
