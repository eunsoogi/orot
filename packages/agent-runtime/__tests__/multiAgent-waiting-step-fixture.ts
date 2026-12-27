import { MemorySaver } from '@langchain/langgraph/web';
import {
  createEuropePmcEvidenceSearchTool,
  createMultiAgentPauseController,
  runMultiAgentWorkflow,
  type EvidenceBatch,
  type MultiAgentWorkflowOptions,
} from '../src';
import {
  makeProvider,
  publication,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';
import { localActionFixture } from './multiAgent-local-action-fixture';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

/** Far above any legitimate run here, so only a graph that repeats a step can reach it. */
const CHECKPOINT_LIMIT = 40;

/** Interactive runs have no graph step limit. Refusing a write ends a repeating run in the test. */
export class BoundedSaver extends MemorySaver {
  saved = 0;

  async put(...args: Parameters<MemorySaver['put']>) {
    this.saved += 1;
    if (this.saved > CHECKPOINT_LIMIT) throw new Error('The workflow kept repeating a step.');
    return super.put(...args);
  }
}

/** Every graph step that can wait for a decision, with the operation whose context it saves. */
export const waitingSteps = [
  { step: 'invokeResponder', phase: 'task_response', operation: 'model-1' },
  { step: 'invokeResearcher', phase: 'evidence_research', operation: 'model-2' },
  { step: 'executeSearch', phase: 'evidence_search', operation: 'tool-1' },
  { step: 'invokeRevision', phase: 'revised_response', operation: 'model-3' },
  { step: 'executeAction', phase: 'local_action', operation: 'tool-1' },
] as const;
export type WaitingStep = (typeof waitingSteps)[number]['step'];

const modelSteps = ['invokeResponder', 'invokeResearcher', 'invokeRevision'] as const;
type Dispatches = { models: number; searches: number; actions: number };

function searchRun(onApproval: (step: WaitingStep) => void) {
  let evidence: EvidenceBatch = { items: [], coverage: [], conflicts: [] };
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: [publication],
  }));
  const adapter = createEuropePmcEvidenceSearchTool({
    service: { search },
    consent: {
      authorize: async () => {
        onApproval('executeSearch');
        return 'authorized';
      },
    },
  });
  const tool = {
    ...adapter,
    async prepareAuthorizedSearch(
      ...args: Parameters<NonNullable<typeof adapter.prepareAuthorizedSearch>>
    ) {
      const prepared = await adapter.prepareAuthorizedSearch!(...args);
      if (prepared.status !== 'authorized') return prepared;
      return {
        status: 'authorized' as const,
        async dispatch() {
          const result = await prepared.dispatch();
          if (!('status' in result)) evidence = result;
          return result;
        },
      };
    },
  };
  const { provider, generate } = makeProvider(scriptedOutputs());
  const options: MultiAgentWorkflowOptions<{ summary: string }> = {
    ...workflowOptions(provider, tool),
    restoreEvidence: async () => evidence,
  };
  const dispatches = (): Dispatches => ({
    models: generate.mock.calls.length,
    searches: search.mock.calls.length,
    actions: 0,
  });
  return { options, dispatches };
}

function actionRun(onApproval: (step: WaitingStep) => void) {
  const f = localActionFixture();
  f.authorize.mockImplementation(async () => {
    onApproval('executeAction');
    return true;
  });
  const options = { ...f.options, restoreEvidence: async () => f.options.initialEvidence };
  const dispatches = (): Dispatches => ({
    models: f.requests.length,
    searches: 0,
    actions: f.execute.mock.calls.length,
  });
  return { options, dispatches };
}

/** Pauses one run at the decision of one step; `resume` continues the same saved graph. */
export async function pausedAt(
  step: WaitingStep,
  location: { recipient: string; remoteProcessing: boolean } = {
    recipient: 'selected-account',
    remoteProcessing: true,
  },
) {
  const pause = createMultiAgentPauseController();
  const run = (step === 'executeAction' ? actionRun : searchRun)((current) => {
    if (current === step) pause.requestPause();
  });
  const { journal, records } = operationJournalFixture();
  const checkpointer = new BoundedSaver();
  const execution = {
    ...run.options.execution,
    ...location,
    budget: {
      ...run.options.execution.budget,
      executionLimits: 'unbounded' as const,
      timeoutMs: null,
    },
  };
  const options = { ...run.options, execution, checkpointer, operationJournal: journal };
  const config = { configurable: { thread_id: 'synthetic-waiting-step' } };
  const first = await runMultiAgentWorkflow(options, {
    config,
    pause,
    // Raised before every model call, on the device and in the cloud. The next model step is the
    // one after the calls already sent.
    onModelApprovalWait(waiting) {
      if (waiting && modelSteps[run.dispatches().models] === step) pause.requestPause();
    },
  });
  return {
    first,
    records,
    dispatches: run.dispatches,
    /** Checkpoints written by the continuation only. */
    async resume() {
      const before = checkpointer.saved;
      const result = await runMultiAgentWorkflow(options, {
        config,
        pause: createMultiAgentPauseController(),
      });
      return { result, checkpoints: checkpointer.saved - before };
    },
  };
}
