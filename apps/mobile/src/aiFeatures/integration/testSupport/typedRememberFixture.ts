import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createManualHistoryRepository } from '@orot/storage';
import { conversationToolIds as ids } from '../../../conversationTools/conversationToolDeclarations';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { currentModelOwner } from './currentModelOwner';
import { apple, localData } from './featureServiceFixtures';
import { healthContextFixture } from './healthContextPersistenceFixture';
import { standingAuthoredRoutineGraphFixture } from './standingAuthoredRoutineGraphFixture';

const session = { id: 'typed-session', version: 0 };
const statementSaves = new Set<string>([
  ids.ordinaryMemory,
  ids.statedMemory,
  ids.currentStatement,
  ids.priorStatement,
]);
export const modelReply = 'Untrusted claim that this was remembered.';

/** One typed message through the shipping integration and service. The model
 * is synthetic: it proposes `statement`, or only replies without one. */
export async function typedRemember(
  providerId: string,
  options: {
    question: string;
    statement?: string;
    consent?: false;
    decline?: true;
    /** The automatic-save setting is on for a routine the user states. */
    automaticSave?: true;
    /** The proof an already mounted conversation gave this send. */
    owner?: RagConversationObserver['templateProposalOwner'];
  },
) {
  const f = await healthContextFixture();
  try {
    const { question, statement } = options;
    const storage = createConversationArtifactStorage(f.database);
    await storage.createSession(session.id, await storage.currentGeneration());
    const request = {
      sessionId: session.id,
      sessionVersion: session.version,
      createdAt: '2035-01-01T00:00:00.000Z',
      question,
    };
    const requestId = 'typed-request';
    await storage.startRequest({ id: requestId, ...request });
    const setting = await standingAuthoredRoutineGraphFixture(
      f.database,
      options.automaticSave ? 'standing-success' : 'standing-opted-out',
      { requestId, ...request },
    );
    const steps: string[] = [];
    const offered: string[][] = [];
    const generate = jest.fn(async (sent: LanguageModelRequest) => {
      steps.push('model');
      offered.push(
        (sent.tools ?? [])
          .map(tool => tool.name)
          .filter(name => statementSaves.has(name))
          .sort(),
      );
      if (statement && offered.length === 1)
        return providerSuccess({
          text: modelReply,
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: 'save-call',
              name: ids.currentStatement,
              arguments: { statement },
            },
          ],
        });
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
        options.consent === false
          ? ('renewal_required' as const)
          : ('authorized' as const),
    };
    const confirm = jest.fn(async (preview: string) => {
      steps.push(`confirm: ${preview}`);
      return !options.decline;
    });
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
        input: Parameters<typeof saveConversationHealthHistory>[1],
        signal: AbortSignal,
      ) => {
        steps.push('save');
        return saveConversationHealthHistory(f.database, input, signal);
      },
      confirmAuthoredMemoryTerminal: (
        input: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
        signal: AbortSignal,
      ) => confirmAuthoredMemoryTerminal(f.database, input, signal),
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
        createOperationRunId: () => 'typed-remember-run',
        ragRunner: runRagConversationTurn,
      }),
    });
    const observer: RagConversationObserver = {
      ...setting.observer,
      inputOrigin: 'composer',
      suppressContextualOpening: true,
      retentionSession: session,
      retentionRequestId: requestId,
      expectedConversationModel: { ...model, isCurrent: () => true },
      templateProposalOwner:
        'owner' in options ? options.owner : currentModelOwner(model),
      confirmHistorySave: confirm,
    };
    const outcome = await sendRagMessage(
      question,
      [],
      new AbortController().signal,
      observer,
    );
    const notes = createManualHistoryRepository(f.database);
    return {
      outcome,
      steps,
      offered,
      searches: search.mock.calls.length,
      saved: (await notes.list()).map(note => note.details),
      evidence: await notes.listEvidence(),
    };
  } finally {
    f.close();
  }
}
