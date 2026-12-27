import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type ConversationToolEvent,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { runContinuableConversationWorkflow } from '../conversationWorkflowContinuation';
import { ragConversationTask, type GroundedRagAnswer } from '../task';

jest.mock('@orot/agent-runtime', () => ({
  ...jest.requireActual('@orot/agent-runtime'),
  runMultiAgentWorkflow: jest.fn(),
}));

const provider = new InMemoryFakeLanguageModelProvider();
const options: MultiAgentWorkflowOptions<GroundedRagAnswer> = {
  task: ragConversationTask,
  provider,
  execution: {
    operationRunId: 'synthetic-run',
    providerId: provider.id,
    modelId: 'synthetic',
    recipient: 'synthetic',
    remoteProcessing: false,
    allowedScope: { sourceKinds: [] },
    budget: DEFAULT_MULTI_AGENT_BUDGET,
  },
  request: 'synthetic',
  initialEvidence: { items: [], coverage: [], conflicts: [] },
  tools: [],
  consent: { authorize: async () => 'authorized' },
  revalidateEvidence: async () => true,
};
const event = (callId: string): ConversationToolEvent => ({
  version: 1,
  operationRunId: 'synthetic-run',
  callId,
  toolName: 'local-records',
  order: 1,
  status: 'started',
  inputSummary: { sourceKind: 'personal_record' },
  sources: [],
});

test.each([
  { returned: true, second: ['after'], first: ['before'] },
  { returned: false, second: [], first: ['before', 'after'] },
])(
  'work after an open decision reports to the lease of the return ($returned)',
  async ({ returned, first, second }) => {
    const reports: string[][] = [];
    const keepDecisionOpen = jest.fn(async () => returned);
    jest
      .mocked(runMultiAgentWorkflow)
      .mockReset()
      .mockImplementationOnce(async (_workflow, invocation) => {
        const pause = invocation!.pause!;
        invocation!.onToolEvent!(event('before'));
        pause.savableWait = false;
        const wait = pause.approvalSignal(new AbortController().signal);
        pause.requestPause();
        await wait.returned();
        invocation!.onToolEvent!(event('after'));
        return { status: 'result', value: 'done' } as never;
      });
    await runContinuableConversationWorkflow(
      options,
      {},
      {
        bindPause: () => {},
        keepDecisionOpen,
        waitForContinue: async () => false,
        persisted: {
          checkpointer: {} as never,
          threadId: 'original-thread',
          initialize: async () => {},
          paused: async () => {},
          claim: async () => {},
        },
      },
      () => {
        const lease: string[] = [];
        reports.push(lease);
        return {
          onBackgroundTool: (tool: ConversationToolEvent) => {
            lease.push(tool.callId);
          },
        } as never;
      },
    );
    expect(keepDecisionOpen).toHaveBeenCalledTimes(1);
    expect(reports[0]).toEqual(first);
    expect(reports[1] ?? []).toEqual(second);
  },
);
