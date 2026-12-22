import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { recoverConversationHealthHistoryResult } from '../../../storage/recoverConversationHealthHistory';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from './featureServiceFixtures';

const saves = new Set<string>(
  Object.values(conversationToolDeclarations)
    .filter(tool => tool.kind === 'action')
    .map(tool => tool.id),
);
export const modelReply = 'Untrusted claim that this was remembered.';

export type SaveCall = Readonly<{
  name: string;
  arguments: Readonly<Record<string, string>>;
}>;

/** The shipping integration and service over a test database, with a synthetic
 * model that proposes `statement` or makes `call` once it is offered, or only
 * replies without one. */
export function rememberingModel(input: {
  readonly providerId: string;
  readonly statement?: string;
  readonly call?: SaveCall;
  /** Every save is listed from the first message on, so the model keeps its
   * call until `renewCall` marks the request it belongs to. */
  readonly holdCall?: boolean;
  /** Runs each time the model is asked, before it answers. */
  readonly onAsk?: () => void;
  readonly consent?: false;
  readonly database: SqlDatabase;
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
}) {
  const { providerId, statement, database, storage } = input;
  const call =
    input.call ??
    (statement
      ? { name: ids.currentStatement, arguments: { statement } }
      : undefined);
  let called = input.holdCall === true;
  const steps: string[] = [];
  const offered: string[][] = [];
  const generate = jest.fn(async (sent: LanguageModelRequest) => {
    steps.push('model');
    input.onAsk?.();
    const names = (sent.tools ?? []).map(tool => tool.name);
    offered.push(names.filter(name => saves.has(name)).sort());
    if (call && !called && names.includes(call.name)) {
      called = true;
      return providerSuccess({
        text: modelReply,
        finishReason: 'tool_calls' as const,
        toolCalls: [{ id: 'save-call', ...call }],
      });
    }
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { answerKind: 'conversation', answer: modelReply },
        citations: [],
      }),
      finishReason: 'complete' as const,
      toolCalls: [],
    });
  });
  const onDevice = providerId === apple.provider.id;
  const provider = {
    ...apple.provider,
    id: providerId,
    generate,
    capabilities: {
      ...apple.provider.capabilities,
      streaming: false,
      toolCalling: true,
    },
  };
  const model = { providerId, modelId: apple.modelId };
  const consent = {
    authorize: async () =>
      input.consent === false
        ? ('renewal_required' as const)
        : ('authorized' as const),
  };
  const search = jest.fn();
  const registry = new LocalEvidenceReferenceRegistry();
  const selectedAi = async () => ({
    status: 'ready' as const,
    selection: model,
    option: onDevice
      ? apple
      : {
          ...apple,
          provider,
          privacyBoundary: 'selected-context-remote' as const,
        },
    provider,
    modelId: model.modelId,
    recipient: 'Synthetic model',
    remoteProcessing: !onDevice,
  });
  const loadData = async () => ({
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
    saveConversationHistory: (
      save: Parameters<typeof saveConversationHealthHistory>[1],
      signal: AbortSignal,
    ) => {
      steps.push('save');
      return saveConversationHealthHistory(database, save, signal);
    },
    recoverConversationHistoryResult: (
      save: Parameters<typeof recoverConversationHealthHistoryResult>[1],
      signal: AbortSignal,
    ) => recoverConversationHealthHistoryResult(database, save, signal),
    confirmAuthoredMemoryTerminal: (
      save: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
      signal: AbortSignal,
    ) => confirmAuthoredMemoryTerminal(database, save, signal),
  });
  const { sendRagMessage } = createConversationSummaryIntegration({
    consent,
    dependencies: {},
    loadData: loadData as never,
    selectedAi,
    registry,
    loadSavedVisitQuestions: jest.fn(),
    sendRagMessage: createRagConversationService({
      selectedAi,
      consent,
      queryConsent: { authorize: async () => 'authorized' as const },
      externalEvidence: { search },
      registry,
      loadLocalData: loadData as never,
      ragRunner: runRagConversationTurn,
    }),
  });
  /** Lets the model make its call, once more for a repeated request. */
  const renewCall = () => {
    called = false;
  };
  return { sendRagMessage, steps, offered, search, model, renewCall };
}
