import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createConsentAuthority } from '../../../agent/execution/consentAuthority';
import { createConsentGeneration } from '../../../agent/execution/consentGeneration';
import { settledTestConnection } from '../../../assistantAppearance/testSupport/settledTestConnection';
import {
  artifactId,
  savedVisitQuestionFixture,
} from '../../../memory/testSupport/savedVisitQuestionFixture';
import { displayedVisitQuestionsBookmarkTarget } from '../../../ragConversation/visitQuestionsBookmarkTarget';
import type { GroundedRagAnswer } from '../../../ragConversation/task';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createOrdinaryConversationMemoryOwner } from '../../../storage/ordinaryConversationMemoryAuthority';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import { apple, localData } from './featureServiceFixtures';
import { prepareConversationMutation } from '../prepareConversationMutation';

export const visitLinkToolId = 'remember-visit-questions';
const empty = { items: [], coverage: [], conflicts: [] };
const emptyHistory = {
  messages: [],
  reports: [],
  references: [],
  sources: [],
  priorTurns: [],
  omitted: false,
  excludedQuestions: [],
};
const task = {
  taskType: 'synthetic-visit-link',
  taskVersion: '1',
  systemPrompt: 'Synthetic',
  resultSchema: { type: 'object' },
  createMessages: ({ request }: { request: string }) => [
    { role: 'user' as const, content: request },
  ],
  validateResult: () => ({ status: 'invalid' as const, reason: 'No receipt.' }),
};

type Db = ReturnType<typeof guardedNativeDatabase>;

export async function runVisitLinkWorkflow(
  setStorage: (
    storage: ReturnType<typeof createConversationArtifactStorage>,
  ) => void,
  opts: {
    enabled?: boolean;
    remote?: boolean;
    confirmProtected?: (db: Db, calls: number) => Promise<boolean>;
    beforeKeychainRead?: (db: Db) => Promise<void>;
  } = {},
) {
  const f = await savedVisitQuestionFixture();
  const settled = settledTestConnection(f.database);
  const database = guardedNativeDatabase(
    settled,
    undefined,
    settled.transactionWithSettlement,
  );
  const storage = createConversationArtifactStorage(
    database,
    o => o === database,
  );
  setStorage(storage);
  let stored: unknown = null;
  let hookActive = false;
  const authority = createConsentAuthority(
    {
      async read() {
        if (hookActive) await opts.beforeKeychainRead?.(database);
        return stored;
      },
      async write(v) {
        stored = v;
      },
    },
    createConsentGeneration,
  );
  const owner = createOrdinaryConversationMemoryOwner(
    database,
    authority,
    'visit-questions-link',
  );
  if (opts.enabled ?? true) expect(await owner.enable(() => true)).toBe(true);
  const displayed = displayedVisitQuestionsBookmarkTarget(f.message)!;
  const confirmHistorySave = jest.fn(async () => true);
  let protectCalls = 0;
  const generate = jest.fn(async () =>
    providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: 'visit-link-call',
          name: visitLinkToolId,
          arguments: { target: 'preceding_visit_questions' },
        },
      ],
    }),
  );
  const selection = {
    providerId: opts.remote ? 'synthetic-tools' : APPLE_PROVIDER_ID,
    modelId: apple.modelId,
  };
  const selected = {
    status: 'ready' as const,
    selection,
    option: apple,
    provider: {
      ...apple.provider,
      id: selection.providerId,
      generate,
      capabilities: { ...apple.provider.capabilities, toolCalling: true },
    },
    modelId: apple.modelId,
    recipient: 'Synthetic on-device',
    remoteProcessing: opts.remote ?? false,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const signal = new AbortController().signal;
  const baseExecution = executionOptions({
    selected,
    operationRunId: 'visit-link-workflow-run',
    registry,
    consent: { authorize: async () => 'authorized' as const },
    consentPurpose: 'record_conversation',
    tools: [],
  });
  const mutation = await prepareConversationMutation(signal, {
    baseExecution,
    photo: undefined,
    photoEvidence: undefined,
    selected,
    data: localData([]).data,
    registry,
    question: '방금 만든 진료 질문 기억해 줘.',
    history: emptyHistory,
    observer: {
      inputOrigin: 'composer',
      retentionSession: { id: 'selected', version: 0 },
      confirmHistorySave,
      expectedConversationModel: { ...selection, isCurrent: () => true },
      templateProposalOwner: {
        ...selection,
        current: () => true,
        recheck: async () => true,
        watch: () => () => {},
      },
      visitQuestionsBookmark: {
        artifactId,
        displayed,
        lease: { id: 'selected', version: 0 },
        current: () => true,
        sameTarget: () => true,
        protection: () => ({
          intact: () => true,
          confirm: async () => {
            protectCalls++;
            return opts.confirmProtected
              ? opts.confirmProtected(database, protectCalls)
              : true;
          },
        }),
        captureLinkAdmission: async () => {
          const captured = await owner.capture();
          hookActive = true;
          return captured;
        },
      },
    },
  });
  const actions =
    'actions' in mutation.execution ? mutation.execution.actions : [];
  const outcome = actions.some(a => a.id === visitLinkToolId)
    ? await runMultiAgentWorkflow<GroundedRagAnswer>(
        {
          ...baseExecution,
          request: '방금 만든 진료 질문 기억해 줘.',
          task,
          initialEvidence: empty,
          actions,
          confirmTerminalLocalAction:
            'confirmTerminalLocalAction' in mutation.execution
              ? mutation.execution.confirmTerminalLocalAction
              : undefined,
        },
        { signal },
      )
    : undefined;
  return {
    base: f,
    database,
    storage,
    mutation,
    outcome,
    confirmHistorySave,
    generate,
    actions,
  };
}
