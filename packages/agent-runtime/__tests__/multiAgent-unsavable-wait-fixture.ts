import { providerSuccess } from '@orot/model-runtime';
import {
  createEuropePmcEvidenceSearchTool,
  createMultiAgentPauseController,
  runMultiAgentWorkflow,
  type LocalActionTool,
} from '../src';
import { item, localActionFixture } from './multiAgent-local-action-fixture';
import { publication } from './multiAgent-external-evidence-fixtures';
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
export const unsavableWaits = [
  {
    name: 'the model call after an in-memory nomination',
    action: sidecar,
    calls: [save],
    wait: 'model',
    nth: 2,
    writes: 0,
    checkpoints: 9,
    // The nomination is no evidence, so the synthetic model has nothing to answer from.
    ends: 'needs_clarification',
  },
  {
    name: 'the model call after a saved action that cannot be recovered',
    action: {},
    calls: [save],
    wait: 'model',
    nth: 2,
    writes: 1,
    checkpoints: 9,
    ends: 'result',
  },
  {
    name: 'a second local action after a saved one',
    action: recoverable,
    calls: [save, save],
    wait: 'action',
    nth: 2,
    writes: 1,
    checkpoints: 11,
    ends: 'result',
  },
  {
    name: 'an outside search after a saved action',
    action: recoverable,
    calls: [save, literature],
    wait: 'search',
    nth: 1,
    writes: 1,
    checkpoints: 11,
    ends: 'result',
  },
  {
    name: 'the confirmation of an action that ends the answer',
    action: { completion: 'host_terminal', execute: async () => empty },
    calls: [save],
    wait: 'action',
    nth: 1,
    writes: 0,
    checkpoints: 7,
    ends: 'result',
  },
] as const satisfies readonly {
  name: string;
  action: Partial<LocalActionTool>;
  calls: readonly string[];
  wait: Wait;
  nth: number;
  writes: number;
  checkpoints: number;
  ends: string;
}[];

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** Leaves the app while the chosen decision is open. Without `onLeft`, no app can keep it open. */
export async function leaveDuring(
  { action, calls, wait, nth }: (typeof unsavableWaits)[number],
  location: { recipient: string; remoteProcessing: boolean },
  onLeft?: (app: {
    decide(): void;
    comeBack(returned: boolean): void;
    progress(): Promise<unknown>;
  }) => Promise<void>,
) {
  const f = localActionFixture();
  const returns: ((returned: boolean) => void)[] = [];
  const pause = createMultiAgentPauseController(
    onLeft && (() => new Promise<boolean>((resolve) => returns.push(resolve))),
  );
  let decided = () => {};
  let leaving = () => {};
  const away = new Promise<void>((resolve) => {
    leaving = resolve;
  });
  const waits: Record<Wait, number> = { model: 0, action: 0, search: 0 };
  let left = false;
  let repeated = 0;
  const decide = async <Value>(kind: Wait, approved: Value): Promise<Value> => {
    if (left) repeated += 1;
    waits[kind] += 1;
    if (kind !== wait || waits[kind] !== nth) return approved;
    left = true;
    pause.requestPause();
    leaving();
    return new Promise<Value>((resolve) => {
      decided = () => resolve(approved);
    });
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
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: [publication],
  }));
  let sent = 0;
  const provider = {
    ...f.options.provider,
    generate: async () => {
      const name = calls[sent];
      sent += 1;
      if (!name)
        return providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { summary: 'Synthetic answer.' },
            citations: [],
          }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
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
  const running = runMultiAgentWorkflow(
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
      confirmTerminalLocalAction: async () => ({ value: { summary: 'Synthetic save.' } }),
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
  if (onLeft) {
    await Promise.race([away, running]);
    await onLeft({
      decide: () => decided(),
      comeBack: (returned) => returns.shift()?.(returned),
      async progress() {
        await settle();
        return {
          waits: { ...waits },
          sent,
          writes,
          searches: search.mock.calls.length,
          checkpoints: checkpointer.saved,
          asked: returns.length,
        };
      },
    });
  }
  const result = await running;
  return {
    result,
    asked: waits[wait],
    left,
    repeated,
    writes,
    sent,
    searches: search.mock.calls.length,
    checkpoints: checkpointer.saved,
  };
}
