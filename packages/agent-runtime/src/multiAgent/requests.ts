import { requestControls } from './requestControls';
import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { MultiAgentBudget, TaskResponderContract, TaskResponderInput } from './contracts';
import { buildTaskMessages, canonicalJson, parseJsonOutput, taskResponseSchema } from './protocol';
import { formatRequestMessages } from './prompts';
export type TaskRequestBuild =
  | { readonly status: 'ready'; readonly request: LanguageModelRequest }
  | { readonly status: 'invalid' | 'unsupported_input' };

// Capability flags select provider features; response parsing and task validation remain local.
export async function buildTaskRequest<TResult>(
  provider: LanguageModelProvider,
  contract: TaskResponderContract<TResult>,
  input: TaskResponderInput,
  budget: MultiAgentBudget,
  correctionInstruction?: string,
  correctionResponse?: LanguageModelResponse,
  overflowInstructions?: string,
): Promise<TaskRequestBuild> {
  try {
    const compact = budget.contextProfile === 'analysis_8k';
    // The graph sends corrections directly without offering native tools.
    const nativeResearch =
      (!compact || !correctionInstruction) &&
      provider.capabilities.toolCalling &&
      Boolean(input.research?.candidateTools.length);
    // Corrections are final responses in the graph, so they cannot advertise another research handoff.
    const effectiveInput =
      correctionInstruction && input.research
        ? {
            ...input,
            research: {
              ...input.research,
              canRequestEvidence: false,
              remainingResearchCycles: 0,
              remainingModelCalls:
                input.research.remainingModelCalls === null
                  ? null
                  : Math.max(0, input.research.remainingModelCalls - 1),
            },
          }
        : input;
    // A closed reference-only answer has no research plan to advertise. The
    // local validator still binds every opaque ID to its full stored reference.
    const compactFinal =
      !nativeResearch &&
      compact &&
      contract.nativeToolResultMode === 'evidence_references' &&
      effectiveInput.research?.canRequestEvidence === false;
    // Narrow-window opt-in writers use the same portable JSON contract on
    // every model. Exact decoding, evidence binding and validation stay local.
    const exactClosedInstructions = compactFinal
      ? contract.closedPortableResultInstructions?.(effectiveInput)
      : undefined;
    const portableInstructions =
      overflowInstructions ??
      exactClosedInstructions ??
      (compact && (nativeResearch || compactFinal)
        ? contract.compactPortableResultInstructions
        : undefined);
    const closedPortable =
      compactFinal &&
      !!portableInstructions &&
      (exactClosedInstructions !== undefined || contract.portableFinalEmbedsCitationIds);
    const nativeResponseFormat = provider.capabilities.structuredOutput && !portableInstructions;
    const taskMessages = buildTaskMessages(
      contract,
      effectiveInput,
      provider.capabilities.structuredOutput ||
        compactFinal ||
        (compact && nativeResearch && contract.nativeToolResultMode === 'evidence_references'),
      Boolean(closedPortable),
    );
    // Providers without a schema channel still need the same envelope and task fields.
    // Local parsing, citation binding and task validation remain authoritative.
    const formattedMessages =
      taskMessages && !nativeResponseFormat
        ? [
            ...taskMessages,
            {
              role: 'user' as const,
              content: portableInstructions
                ? portableInstructions + (nativeResearch ? ' Use native tools for evidence.' : '')
                : JSON.stringify({
                    outputRequirements:
                      'For a final task response, return only a JSON object matching responseSchema. Do not add Markdown fences or prose outside the object. ' +
                      (nativeResearch
                        ? 'Use native tools for permitted evidence requests.'
                        : 'Use request_evidence only when the response schema and research scope permit it.'),
                    responseSchema: taskResponseSchema(
                      contract,
                      effectiveInput,
                      nativeResearch,
                      true,
                    ),
                  }),
            },
          ]
        : taskMessages;
    const bodyMessages =
      formattedMessages && correctionInstruction
        ? [
            ...formattedMessages,
            // Keep the rejected answer as untrusted assistant context, not instructions or persisted state.
            // The caller already bounded and parsed it; dispatch still checks the entire request and consent.
            ...(correctionResponse
              ? [
                  {
                    role: 'assistant' as const,
                    content: canonicalJson(await parseJsonOutput(correctionResponse)),
                  },
                ]
              : []),
            { role: 'user' as const, content: correctionInstruction },
          ]
        : formattedMessages;
    if (!bodyMessages || !bodyMessages.some((message) => message.role === 'user'))
      return { status: 'invalid' };
    const research = effectiveInput.research;
    const first = bodyMessages[0];
    const split =
      !compact &&
      !correctionInstruction &&
      provider.capabilities.orderedConversationPrefix &&
      first?.role === 'user' &&
      typeof first.content === 'string'
        ? contract.splitConversationTurn?.(first.content)
        : undefined;
    // The native request carries its actual offered tools with their schemas.
    // Keep planning limits and scope, but do not describe a second candidate
    // catalog that may differ from the live native offers.
    const planning =
      (compact || split) && nativeResearch && research
        ? {
            canRequestEvidence: research.canRequestEvidence,
            allowedScope: research.allowedScope,
            remainingModelCalls: research.remainingModelCalls,
            remainingToolCalls: research.remainingToolCalls,
            remainingResearchCycles: research.remainingResearchCycles,
          }
        : research;
    const capacity = `Research planning capacity for this response: ${JSON.stringify(planning)}`;
    const compactSystem =
      compactFinal && !closedPortable
        ? contract.closedBoundedSystemPrompt?.(effectiveInput)
        : undefined;
    const compactContinuation =
      compact &&
      nativeResearch &&
      !correctionInstruction &&
      research?.canRequestEvidence === true &&
      contract.nativeToolResultMode === 'evidence_references'
        ? contract.openBoundedSystemPrompt?.(effectiveInput)
        : undefined;
    const systemPrompt =
      (compactContinuation === undefined ? undefined : `${compactContinuation}\n${capacity}`) ??
      compactSystem ??
      (closedPortable
        ? [
            contract.scopedFinalSystemPrompt?.(effectiveInput) ?? contract.systemPrompt,
            'Final only: no tools, no invented evidence; preserve uncertainty.',
          ].join('\n')
        : [
            contract.scopedFinalSystemPrompt?.(effectiveInput) ?? contract.systemPrompt,
            compact
              ? 'Return type=result, a schema-valid value and exact used evidenceIds as citations.'
              : 'When the supplied evidence supports the task, return type=result with value matching the task schema and citations containing the used evidenceId strings.',
            nativeResearch
              ? 'Call an available tool when a specific missing fact prevents a supported result.'
              : 'Use type=request_evidence only if the task permits more research and a specific missing fact prevents a supported result.',
            compact
              ? 'Preserve task uncertainty or clarification. Uncertainty alone does not warrant another read.'
              : 'Preserve task-defined uncertainty and clarification outcomes. Do not request evidence merely because a result is uncertain.',
            ...(contract.isEvidenceIndependentResult
              ? [
                  'A task-defined non-factual conversation response needs no evidence or tool call. Substantive factual claims still require supporting evidence.',
                ]
              : []),
            ...(effectiveInput.research
              ? [
                  compact
                    ? 'Tools require their own scope and consent; external reads need the approved destination, purpose and data scope.'
                    : 'Candidate tools remain subject to their adapter scope and consent checks. Planning capacity is not permission; an external search must be covered by the user-approved destination, purpose and data scope.',
                  compact
                    ? 'No initial evidence does not mean that search ran or found no records.'
                    : nativeResearch
                      ? 'Empty initial evidence is not a completed search. Obtain missing facts through the supplied tools before answering.'
                      : 'Empty initial evidence does not mean a search returned no results. When the task permits research and supporting facts are missing, use type=request_evidence if canRequestEvidence is true instead of claiming a search failed or returning an unsupported answer.',
                  compact
                    ? 'When canRequestEvidence is false, do not search again. Never invent evidence.'
                    : 'When canRequestEvidence is false, do not request another search. Preserve any task-defined uncertainty or clarification; never invent supporting evidence.',
                  // Keep stable policy before turn-varying context for exact-prefix reuse.
                  ...(compactFinal || split ? [] : [capacity]),
                ]
              : []),
          ].join('\n'));
    // Keep history untrusted. Capacity, citation IDs, output constraints and the
    // current question may change on every call and must follow that history.
    const messages = await formatRequestMessages(
      systemPrompt,
      split
        ? [
            // One user message per history block keeps each earlier exchange a separate block.
            ...(split.history ?? []).map((content) => ({ role: 'user' as const, content })),
            ...(research ? [{ role: 'user' as const, content: capacity }] : []),
            ...bodyMessages.slice(1),
            { role: 'user', content: split.turn },
          ]
        : bodyMessages,
    );
    const supportsMessages = messages.every((message) => {
      if (message.role === 'tool') return false;
      if (typeof message.content === 'string')
        return provider.capabilities.inputTypes.includes('text');
      return message.content.every((part) => provider.capabilities.inputTypes.includes(part.type));
    });
    if (!supportsMessages) return { status: 'unsupported_input' };
    const request: LanguageModelRequest = {
      messages,
      ...(split
        ? {
            conversationPrefix: split.history?.length
              ? { hasHistory: true, historyBlocks: split.history.length }
              : { hasHistory: false },
          }
        : {}),
      ...requestControls(provider, budget, 0.2),
    };
    const completedRequest = nativeResponseFormat
      ? {
          ...request,
          responseFormat: {
            name: 'task_response',
            schema: taskResponseSchema(contract, effectiveInput, nativeResearch),
          },
        }
      : request;
    return { status: 'ready', request: completedRequest };
  } catch {
    return { status: 'invalid' };
  }
}
export { responderResearchAvailability } from './researchAvailability';
export { buildResearchRequest } from './researchRequest';
