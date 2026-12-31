import { MemorySaver } from '@langchain/langgraph/web';
import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import {
  createEuropePmcEvidenceSearchTool,
  createMultiAgentPauseController,
  type EvidenceBatch,
} from '../src';
import {
  makeProvider,
  publication,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

export function toolApprovalFixture(pauseAt?: 'tool' | 'model' | 'post-tool') {
  const pause = createMultiAgentPauseController();
  let evidence: EvidenceBatch = { items: [], coverage: [], conflicts: [] };
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: [publication],
  }));
  let toolApprovals = 0;
  const externalConsent = {
    authorize: jest.fn(async () => {
      if (++toolApprovals === 1 && pauseAt === 'tool') pause.requestPause();
      return 'authorized' as const;
    }),
  };
  const adapter = createEuropePmcEvidenceSearchTool({
    service: { search },
    consent: externalConsent,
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
  const requests: LanguageModelRequest[] = [];
  const base = makeProvider([]).provider;
  const provider = {
    ...base,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate: jest.fn(async (request: LanguageModelRequest) => {
      requests.push(request);
      return requests.length === 1
        ? providerSuccess({
            text: '',
            finishReason: 'tool_calls' as const,
            toolCalls: [
              { id: 'synthetic-call', name: tool.id, arguments: { query: 'synthetic literature' } },
            ],
          })
        : providerSuccess({
            text: scriptedOutputs()[2]!,
            finishReason: 'complete' as const,
            toolCalls: [],
          });
    }),
  };
  let approvals = 0;
  const consent = {
    authorize: jest.fn(async () => {
      if (++approvals === 2 && pauseAt === 'model') pause.requestPause();
      return 'authorized' as 'authorized' | 'renewal_required';
    }),
  };
  const journal = operationJournalFixture();
  const options = {
    ...workflowOptions(provider, tool),
    consent,
    checkpointer: new MemorySaver(),
    operationJournal: journal.journal,
    restoreEvidence: async () => evidence,
    onAcceptedSearch: () => {
      if (pauseAt === 'post-tool') pause.requestPause();
    },
  };
  const config = { configurable: { thread_id: 'synthetic-native-tool-approval' } };
  return {
    pause,
    options,
    config,
    requests,
    search,
    consent,
    externalConsent,
    records: journal.records,
  };
}
