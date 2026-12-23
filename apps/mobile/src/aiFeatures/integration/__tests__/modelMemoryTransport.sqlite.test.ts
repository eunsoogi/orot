import type { SqlDatabase } from '@orot/storage';
import {
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { workflowOptions } from '../../../../../../packages/agent-runtime/__tests__/multiAgent-external-evidence-fixtures';
import { conversationModelConsent } from '../../../agent/execution/testSupport/conversationModelConsent';
import { makeProvider } from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  memoryKindsIn,
  memoryLookupQuery,
  openStoredMemoryKinds,
} from '../../../memory/testSupport/storedMemoryKinds';
import { executionOptions } from '../featureServiceExecution';
import { requireSelectedAi } from '../provider';
import { onDevice } from '../testSupport/conversationToolOfferRequests';
import { memoryLookupPurposes } from '../testSupport/modelMemoryLookups';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend:
    require('../../../memory/testSupport/storedMemoryKinds').statementFirstEmbedding(),
}));

const outputs = [
  JSON.stringify({
    text: '',
    toolCalls: [
      {
        id: 'memory-lookup',
        name: appDataReads.memory,
        arguments: { query: memoryLookupQuery },
      },
    ],
    finishReason: 'tool_calls',
  }),
  JSON.stringify({ type: 'result', value: { summary: 'Done' }, citations: [] }),
];

/** One workflow run whose model asks for memories. The transport is a mock; the
 * agreement check, the tool and the request that would be sent are the app's. */
async function ask(
  purpose: Exclude<keyof typeof memoryLookupPurposes, 'a voice call'>,
  consentPurpose: Parameters<typeof executionOptions>[0]['consentPurpose'],
  where: 'on-device' | 'external',
) {
  const base =
    where === 'external' ? publicEvidenceFixture().selected : onDevice;
  const { provider: model, requests } = makeProvider(outputs);
  const provider = { ...model, id: base.provider.id };
  // The shared fixtures state a window too small for any lookup result.
  const option = { ...base.option, provider, contextWindowTokens: 131072 };
  const selected = requireSelectedAi({ ...base, provider, option });
  const consent = conversationModelConsent(
    { providerId: provider.id, modelId: selected.modelId },
    selected.recipient,
    'saved-results',
  );
  const returned: unknown[] = [];
  const looked = await memoryLookupPurposes[purpose]();
  // Offering this one tool keeps the prompt within the analysis size limit.
  const tools = looked.tools
    .filter(tool => tool.id === appDataReads.memory)
    .map((tool): EvidenceSearchTool => ({
      ...tool,
      async search(...args) {
        const batch = await tool.search(...args);
        returned.push(batch);
        return batch;
      },
    }));
  const options = executionOptions({
    selected,
    consent,
    registry: looked.registry,
    tools,
    operationRunId: 'synthetic-run',
    consentPurpose,
  });
  await runMultiAgentWorkflow({
    ...workflowOptions(provider, tools[0]!),
    ...options,
  });
  return { requests, returned, consent };
}

test.each([
  ['Conversation', 'record_conversation'],
  ['Disease Possibility', 'disease_hypotheses'],
  ['Health Pattern Finder', 'symptom_summary'],
] as const)(
  '%s sends no statement to an external model and gives every model the same memories',
  async (purpose, consentPurpose) => {
    const f = await openStoredMemoryKinds(database => {
      mockDatabase = database;
    });
    try {
      const external = await ask(purpose, consentPurpose, 'external');
      expect(external.requests).toHaveLength(2);
      expect(memoryKindsIn(external.requests)).toEqual(['history', 'question']);
      expect(external.consent.authorize).toHaveBeenCalled();
      expect(
        memoryKindsIn(
          external.consent.authorize.mock.calls.map(([sent]) => sent.payload),
        ),
      ).toEqual(['history', 'question']);
      const local = await ask(purpose, consentPurpose, 'on-device');
      expect(memoryKindsIn(local.requests)).toEqual(['history', 'question']);
      expect(external.returned).toHaveLength(1);
      expect(local.returned).toEqual(external.returned);
    } finally {
      await f.close();
    }
  },
);
