import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import type {
  MediaToolTurnStep,
  ToolCall,
  ToolCallResult,
  ToolDefinition,
} from '@orot/model-runtime';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createConversationMediaToolSource } from '../conversationMediaToolSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { createPersonalSearchFixture } from './personalSearchFixture';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';

/** The earlier synthetic record a shared read returns in these tests. */
export const earlierRecordId = 'synthetic-personal-note';

/**
 * Synthetic local data, a tool-calling selection and a consent port for a
 * photo or file turn. No device, Simulator, account or network is used.
 */
export function mediaToolTurnFixture(
  decide: (
    request: OutboundProcessingRequest,
  ) => 'authorized' | 'renewal_required' = () => 'authorized',
) {
  const { selected: base } = publicEvidenceFixture();
  const provider = {
    ...base.provider,
    capabilities: { ...base.provider.capabilities, toolCalling: true },
  };
  const selected = {
    ...base,
    provider,
    option: { ...base.option, provider },
  };
  const source = createPersonalSearchFixture('rag');
  // The repository still holds the earlier record, so a cited read can be
  // proved current before the answer is shown, as in a typed turn.
  (source.data as { repository: unknown }).repository = {
    readRecord: jest.fn(async (kind: string, id: string) => {
      const { candidates } = await source.data.readCandidates!(
        {} as never,
        new AbortController().signal,
      );
      return (
        candidates.find(entry => entry.kind === kind && entry.record.id === id)
          ?.record ?? null
      );
    }),
  } as never;
  const authorize = jest.fn<
    ReturnType<ExecutionConsentPort['authorize']>,
    Parameters<ExecutionConsentPort['authorize']>
  >(async request => decide(request));
  const consent: ExecutionConsentPort = {
    authorize,
    isAuthorizationCurrent: () => true,
  };
  const loadLocalData = jest.fn(async () => source.data);
  const tools = createConversationMediaToolSource({
    loadLocalData,
    registry: source.registry,
    consent,
    createOperationRunId: () => 'synthetic-media-run',
  });
  /** The tools a typed composer turn with the same model and consent gets. */
  const typedTurnToolIds = () =>
    createConversationToolBundle({
      data: source.data,
      registry: source.registry,
      observer: { inputOrigin: 'composer' },
      researchInputs: createResearchInputTracker(source.registry, source.data),
      publicSearchSucceeded: false,
      selected,
    })
      .prepareExecution({
        selected,
        operationRunId: 'synthetic-typed',
        consent,
      })
      .tools.map(tool => tool.id);
  return {
    selected,
    source,
    consent,
    authorize,
    loadLocalData,
    tools,
    typedTurnToolIds,
  };
}

/**
 * A synthetic provider turn that calls the given tools once, then answers.
 * It records every start and continuation so a test can prove the original
 * travelled once and tool results never carried it.
 */
export function scriptedMediaTurn(
  calls: readonly ToolCall[],
  answer = 'Synthetic comparison with the earlier record.',
  onToolCall?: () => void,
  onContinue?: () => void,
) {
  const starts: { tools: readonly ToolDefinition[]; request: unknown }[] = [];
  const continuations: (readonly ToolCallResult[])[] = [];
  const answerStep: MediaToolTurnStep = { kind: 'answer', text: answer };
  const start = jest.fn(
    async (
      request: { readonly tools: readonly ToolDefinition[] } & object,
    ): Promise<MediaToolTurnStep | null> => {
      starts.push({ tools: request.tools, request });
      onToolCall?.();
      return {
        kind: 'tool_calls',
        calls,
        continue: async results => {
          continuations.push(results);
          onContinue?.();
          return answerStep;
        },
      };
    },
  );
  return { start, starts, continuations };
}
