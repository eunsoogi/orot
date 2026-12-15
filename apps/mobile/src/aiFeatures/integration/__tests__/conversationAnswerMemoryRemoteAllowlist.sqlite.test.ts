import {
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { conversationAnswerMemoryProviderOwner } from '../conversationAnswerMemoryProviderOwner';
import { conversationMutationExecution } from '../conversationMutationExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';
import type { SelectedAiResolution } from '../provider';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';

/**
 * The remote answer-memory list admits only the ChatGPT plan's native owner. A
 * test-only remote adapter and every API-key vendor get no memory action and no
 * saved answer, while every other condition of that gate stays as before.
 */
type Ready = Extract<SelectedAiResolution, { status: 'ready' }>;
const planId = 'chatgpt-plan:synthetic-client:synthetic-model';
const modelId = 'synthetic-model';
const toolId = 'remember-conversation-answer';
const sessionId = 'synthetic-session';
const sourceId = 'synthetic-artifact';
const currentId = 'synthetic-request';

function remoteSelection(providerId: string): Ready {
  const provider: LanguageModelProvider = {
    id: providerId,
    kind: 'language-model',
    displayName: 'Synthetic remote provider',
    capabilities: {
      streaming: false,
      toolCalling: true,
      structuredOutput: false,
      inputTypes: ['text'],
    },
    generate: jest.fn(async () =>
      providerSuccess({
        text: '',
        toolCalls: [],
        finishReason: 'complete' as const,
      }),
    ),
  };
  return {
    status: 'ready',
    selection: { providerId, modelId },
    provider,
    modelId,
    recipient: 'synthetic recipient',
    remoteProcessing: true,
  } as Ready;
}

const owner = (providerId: string, current = true) => ({
  providerId,
  modelId,
  current: () => current,
  recheck: jest.fn(async () => true),
  watch: () => () => {},
});

const unlisted = [
  'test-remote-model',
  ...apiKeyProviders.map(descriptor => descriptor.id),
];

it('keeps every other condition of the remote answer-memory gate', () => {
  const offer = (
    selected: Ready,
    observer: RagConversationObserver = {
      templateProposalOwner: owner(selected.provider.id),
    },
  ) => conversationAnswerMemoryProviderOwner(selected, observer);
  const plan = remoteSelection(planId);
  expect(offer(plan)).toBeDefined();
  expect(offer({ ...plan, remoteProcessing: false })).toBeUndefined();
  expect(
    offer({
      ...plan,
      provider: {
        ...plan.provider,
        capabilities: { ...plan.provider.capabilities, toolCalling: false },
      },
    }),
  ).toBeUndefined();
  for (const observer of [
    { templateProposalOwner: owner(planId), protectedLocalInput: true },
    { templateProposalOwner: owner(planId), expectedVoiceSelection: {} },
    { templateProposalOwner: owner('chatgpt-plan:other-client:other') },
    { templateProposalOwner: { ...owner(planId), modelId: 'other-model' } },
    { templateProposalOwner: owner(planId, false) },
    {},
  ] as RagConversationObserver[])
    expect(offer(plan, observer)).toBeUndefined();
  for (const providerId of unlisted)
    expect(offer(remoteSelection(providerId))).toBeUndefined();
});

it.each([...unlisted, planId])(
  'offers a remote answer-memory write only to the plan owner: %s',
  async providerId => {
    const box = await healthContextFixture();
    try {
      const storage = createConversationArtifactStorage(box.database);
      await storage.createSession(sessionId, await storage.currentGeneration());
      const prior = {
        id: sourceId,
        sessionId,
        sessionVersion: 0,
        createdAt: '2026-11-25T00:00:00.000Z',
        question: 'Synthetic preceding question.',
      };
      await storage.startRequest(prior);
      await storage.append({
        ...prior,
        providerId,
        modelId,
        answer: 'Synthetic answer for the local approval sheet.',
        status: 'complete',
        sources: box.saved.sources,
      });
      await storage.startRequest({
        ...prior,
        id: currentId,
        question: 'Remember the previous answer.',
        createdAt: '2026-11-25T00:00:01.000Z',
      });
      const selected = remoteSelection(providerId);
      const registry = new LocalEvidenceReferenceRegistry();
      const confirm = jest.fn(async () => true);
      const mutation = conversationMutationExecution({
        baseExecution: executionOptions({
          consentPurpose: 'record_conversation',
          selected,
          operationRunId: 'remote-answer-memory-allowlist',
          registry,
          consent: { authorize: jest.fn(async () => 'authorized' as const) },
          tools: [],
        }),
        selected,
        registry,
        data: {
          openConversationArtifactStorage: async () => storage,
        } as AiFeatureLocalData,
        observer: {
          inputOrigin: 'composer',
          expectedConversationModel: { providerId, modelId },
          retentionSession: { id: sessionId, version: 0 },
          retentionRequestId: currentId,
          retainedHistory: [{ id: sourceId, question: prior.question }],
          confirmHistorySave: confirm,
          templateProposalOwner: owner(providerId),
        },
        photo: undefined,
        photoEvidence: undefined,
        question: 'Remember the previous answer.',
        remoteMemory: {
          intent: 'conversation',
          entryKey: 'mounted-conversation',
        },
        history: {
          messages: [],
          reports: [],
          references: [],
          sources: [],
          priorTurns: [],
          historicalDialogueParents: [
            { id: sourceId, createdAt: prior.createdAt },
          ],
          omitted: false,
          excludedQuestions: [],
        },
      });
      const actions =
        'actions' in mutation.execution ? mutation.execution.actions : [];
      expect(actions.some(action => action.id === toolId)).toBe(
        providerId === planId,
      );
      expect(await storage.listSavedConversationAnswers()).toHaveLength(0);
      expect(confirm).not.toHaveBeenCalled();
      expect(selected.provider.generate).not.toHaveBeenCalled();
      mutation.disposeAnswerMemory?.();
    } finally {
      box.close();
    }
  },
);
