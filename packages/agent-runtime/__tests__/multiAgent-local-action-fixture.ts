import { providerSuccess } from '@orot/model-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceBatch, LocalActionTool, MultiAgentWorkflowOptions } from '../src';
import { makeProvider, reference, workflowOptions } from './multiAgent-external-evidence-fixtures';

export const item = {
  ...reference,
  sourceKind: 'personal_record' as const,
  sourceId: 'local-history',
  evidenceId: 'saved-note',
  locator: {},
  content: 'Synthetic user report',
  reviewState: 'unreviewed' as const,
};
const batch: EvidenceBatch = {
  items: [item],
  coverage: [
    {
      sourceKind: 'personal_record',
      searchedSourceIds: [item.sourceId],
      gaps: [],
      truncated: false,
      resultLimit: 1,
      returnedCount: 1,
    },
  ],
  conflicts: [],
};
/** One synthetic native tool call that saves a user report, then one cited answer. */
export function localActionFixture(approved = true) {
  const authorize = jest.fn(async () => approved);
  const execute = jest.fn(async () => batch);
  const action: LocalActionTool = {
    id: 'save-history',
    version: '1',
    description: 'Save approved user report',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    parseInput: (value) =>
      (value as { text?: string })?.text === 'Synthetic user report'
        ? { text: 'Synthetic user report' }
        : undefined,
    authorize,
    execute,
  };
  const base = makeProvider([]).provider;
  const requests: LanguageModelRequest[] = [];
  const provider = {
    ...base,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate: async (request: LanguageModelRequest) => {
      requests.push(request);
      return requests.length === 1
        ? providerSuccess({
            text: '',
            toolCalls: [
              { id: 'action-call', name: action.id, arguments: { text: 'Synthetic user report' } },
            ],
            finishReason: 'tool_calls' as const,
          })
        : providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { summary: 'Saved synthetic report.' },
              citations: [{ ...item, content: undefined }],
            }),
            toolCalls: [],
            finishReason: 'complete' as const,
          });
    },
  };
  const baseOptions = workflowOptions(provider, {} as never);
  const options: MultiAgentWorkflowOptions<{ summary: string }> = {
    ...baseOptions,
    execution: { ...baseOptions.execution, allowedScope: { sourceKinds: ['personal_record'] } },
    tools: [],
    actions: [action],
    task: { ...baseOptions.task, taskType: 'synthetic-history-action' },
  };
  return { options, action, authorize, execute, requests };
}
