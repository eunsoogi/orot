import { providerSuccess } from '@orot/model-runtime';
import {
  createEuropePmcEvidenceSearchTool,
  createMultiAgentPauseController,
  runMultiAgentWorkflow,
  type LocalActionTool,
} from '../src';
import { item, localActionFixture } from './multiAgent-local-action-fixture';
import { BoundedSaver } from './multiAgent-waiting-step-fixture';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

type Wait = 'model' | 'action' | 'search';
const empty = { items: [], coverage: [], conflicts: [] };
const sidecar: Partial<LocalActionTool> = {
  completion: 'host_sidecar',
  execute: async () => ({ ...empty, sidecarStatus: 'staged' }),
};
const recoverable: Partial<LocalActionTool> = {
  recover: async ({ evidenceReferences }) => evidenceReferences,
};
const save = 'save-history';
const literature = 'europe-pmc-publication-search';

/** Waits whose state `resumeState` refuses, so a pause cannot leave a saved copy to continue.
 * `checkpoints` is every write of the whole run, up to and including the interrupted step. */
const unsavableWaits = [
  {
    name: 'the model call after an in-memory nomination',
    action: sidecar,
    calls: [save],
    wait: 'model',
    nth: 2,
    writes: 0,
    checkpoints: 9,
  },
  {
    name: 'the model call after a saved action that cannot be recovered',
    action: {},
    calls: [save],
    wait: 'model',
    nth: 2,
    writes: 1,
    checkpoints: 9,
  },
  {
    name: 'a second local action after a saved one',
    action: recoverable,
    calls: [save, save],
    wait: 'action',
    nth: 2,
    writes: 1,
    checkpoints: 11,
  },
  {
    name: 'an outside search after a saved action',
    action: recoverable,
    calls: [save, literature],
    wait: 'search',
    nth: 1,
    writes: 1,
    checkpoints: 11,
  },
  {
    name: 'the confirmation of an action that ends the answer',
    action: { completion: 'host_terminal' },
    calls: [save],
    wait: 'action',
    nth: 1,
    writes: 0,
    checkpoints: 7,
  },
] as const satisfies readonly {
  name: string;
  action: Partial<LocalActionTool>;
  calls: readonly string[];
  wait: Wait;
  nth: number;
  writes: number;
  checkpoints: number;
}[];

/** Leaves the app while the chosen decision is open. Nobody answers that decision. */
async function leaveDuring(
  { action, calls, wait, nth }: (typeof unsavableWaits)[number],
  location: { recipient: string; remoteProcessing: boolean },
) {
  const f = localActionFixture();
  const pause = createMultiAgentPauseController();
  const waits: Record<Wait, number> = { model: 0, action: 0, search: 0 };
  let left = false;
  let repeated = 0;
  const decide = async <Value>(kind: Wait, approved: Value): Promise<Value> => {
    if (left) repeated += 1;
    waits[kind] += 1;
    if (kind !== wait || waits[kind] !== nth) return approved;
    left = true;
    pause.requestPause();
    return new Promise<Value>(() => {});
  };
  let writes = 0;
  const saving: LocalActionTool = {
    ...f.action,
    execute: async () => {
      writes += 1;
      const saved = { ...item, evidenceId: `saved-note-${writes}` };
      return {
        ...empty,
        items: [saved],
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: [saved.sourceId],
            gaps: [],
            truncated: false,
            resultLimit: 1,
            returnedCount: 1,
          },
        ],
      };
    },
    ...action,
    authorize: () => decide('action', true),
  };
  const search = jest.fn();
  let sent = 0;
  const provider = {
    ...f.options.provider,
    generate: async () => {
      const name = calls[sent];
      sent += 1;
      if (!name) throw new Error('The answer went on without a decision.');
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: `call-${sent}`,
            name,
            arguments:
              name === save ? { text: 'Synthetic user report' } : { query: 'synthetic topic' },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    },
  };
  const checkpointer = new BoundedSaver();
  const { journal } = operationJournalFixture();
  const { execution } = f.options;
  const result = await runMultiAgentWorkflow(
    {
      ...f.options,
      provider,
      actions: [saving],
      tools: [
        createEuropePmcEvidenceSearchTool({
          service: { search },
          consent: { authorize: () => decide('search', 'authorized' as const) },
        }),
      ],
      consent: { authorize: () => decide('model', 'authorized' as const) },
      confirmTerminalLocalAction: async () => undefined,
      checkpointer,
      operationJournal: journal,
      execution: {
        ...execution,
        ...location,
        allowedScope: { sourceKinds: ['personal_record', 'external_medical'] },
        budget: { ...execution.budget, executionLimits: 'unbounded', timeoutMs: null },
      },
    },
    {
      config: { configurable: { thread_id: 'synthetic-unsavable-wait' } },
      pause,
      // An on-device request asks for no permission, but it waits at the same boundary.
      onModelApprovalWait(waiting) {
        if (waiting && !location.remoteProcessing) decide('model', undefined);
      },
    },
  );
  return {
    result,
    left,
    repeated,
    writes,
    sent,
    searches: search.mock.calls.length,
    checkpoints: checkpointer.saved,
  };
}

describe.each([
  { recipient: 'device', remoteProcessing: false },
  { recipient: 'selected-account', remoteProcessing: true },
])('a decision that cannot be saved ($recipient)', (location) => {
  test.each(unsavableWaits)('$name is not repeated after the app is left', async (unsavable) => {
    const run = await leaveDuring(unsavable, location);
    expect(run).toMatchObject({
      left: true,
      repeated: 0,
      sent: unsavable.calls.length,
      searches: 0,
      writes: unsavable.writes,
      checkpoints: unsavable.checkpoints,
    });
    expect(run.result.status).toBe('unavailable');
  });
});
