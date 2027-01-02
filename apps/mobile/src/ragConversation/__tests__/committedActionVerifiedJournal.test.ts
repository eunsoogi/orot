import {
  DEFAULT_MULTI_AGENT_BUDGET,
  preparePendingActionRecovery,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { continueClaimedConversationWorkflow } from '../continueClaimedConversationWorkflow';
import { runCommittedActionConversationWorkflow } from '../runCommittedActionConversationWorkflow';
import { ragConversationTask, type GroundedRagAnswer } from '../task';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';

jest.mock('@orot/agent-runtime', () => ({
  ...jest.requireActual('@orot/agent-runtime'),
  preparePendingActionRecovery: jest.fn(
    async (_state: unknown, durable: unknown) => durable,
  ),
}));
jest.mock('../conversationWorkflowResumeStages', () => ({
  ...jest.requireActual('../conversationWorkflowResumeStages'),
  conversationResumeCheckpoint: () => ({
    checkpointer: {
      getTuple: async () => ({
        checkpoint: {
          id: 'checkpoint-1',
          channel_values: {
            terminal: false,
            pendingOperation: { kind: 'tool', operationKey: 'tool-1' },
            evidenceReferences: [],
            phase: 'local_action',
          },
        },
      }),
    },
    config: { configurable: { thread_id: 'thread-1' } },
  }),
  matchesConversationResumeInput: () => true,
  conversationResumeEvidence: () => ({
    context: undefined,
    snapshotEvidence: () => [],
    rememberRecoveredResult: jest.fn(),
  }),
  conversationResumeJournal: async () => ({}),
  conversationResumeClaimValidation: () => async () => true,
}));
jest.mock('../../storage/conversationActionRecoveryClaim', () => ({
  createConversationActionRecoveryClaim: () => ({
    claim: async () => ({ attempt: 1 }),
  }),
}));
jest.mock('../../storage/coldConversationActionCapture', () => ({
  coldConversationActionCapture: () => jest.fn(),
}));
jest.mock('../continueClaimedConversationWorkflow', () => ({
  continueClaimedConversationWorkflow: jest.fn(async () => ({
    status: 'result',
  })),
}));

beforeEach(() => {
  jest.mocked(preparePendingActionRecovery).mockClear();
  jest.mocked(continueClaimedConversationWorkflow).mockClear();
});

test.each([
  ...apiKeyProviders.map(descriptor => ({
    providerId: descriptor.id,
    expected: true,
  })),
  { providerId: 'synthetic', expected: false },
])(
  'committed-action cold resume sets journalVerifiedModelDecisions=$expected for $providerId',
  async ({ providerId, expected }) => {
    const provider = new InMemoryFakeLanguageModelProvider({ id: providerId });
    const descriptor: ConversationColdResumeDescriptor = {
      version: 1,
      manifest: {
        requestId: 'request-1',
        sessionId: 'session-1',
        sessionVersion: 0,
        threadId: 'thread-1',
        operationRunId: 'run-1',
        providerId,
        modelId: 'synthetic-model',
        recipient: 'synthetic',
        inputIdentity: 'synthetic-input',
        contextIdentity: 'synthetic-context',
        scopeIdentity: 'synthetic-scope',
        approvalIdentity: 'synthetic-approval',
        budgetIdentity: 'synthetic-budget',
        workflowVersion: '1',
      },
      checkpointId: 'checkpoint-1',
      attempt: 1,
      request: 'synthetic question',
      submittedInput: null,
      exactInput: 'synthetic-input',
      reconstruction: {},
    };
    const options: MultiAgentWorkflowOptions<GroundedRagAnswer> = {
      task: ragConversationTask,
      provider,
      execution: {
        operationRunId: 'run-1',
        providerId,
        modelId: 'synthetic-model',
        recipient: 'synthetic',
        remoteProcessing: false,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: DEFAULT_MULTI_AGENT_BUDGET,
      },
      request: 'synthetic question',
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      tools: [],
      consent: { authorize: async () => 'authorized' },
    };

    await runCommittedActionConversationWorkflow({
      database: {} as never,
      descriptor,
      actionRecovery: {
        descriptor: { stage: { reconstruction: descriptor } } as never,
        process: { identity: 'proc-2' } as never,
      },
      options,
      invocation: {},
      validateSelection: async () => {},
      capture: async () => ({}),
    });

    expect(preparePendingActionRecovery).toHaveBeenCalledTimes(1);
    const durable = jest.mocked(preparePendingActionRecovery).mock.calls[0]![1];
    expect(durable.journalVerifiedModelDecisions).toBe(expected);
    expect(continueClaimedConversationWorkflow).toHaveBeenCalledTimes(1);
    const continued = jest.mocked(continueClaimedConversationWorkflow).mock
      .calls[0]![0];
    expect(continued.workflowOptions).toBe(durable);
    expect(continued.workflowOptions.journalVerifiedModelDecisions).toBe(
      expected,
    );
  },
);
