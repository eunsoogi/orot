import type { SqlDatabase } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  memoryKindsIn,
  memoryLookupQuery,
  openStoredMemoryKinds,
} from '../../../memory/testSupport/storedMemoryKinds';
import { conversationModelConsent } from '../../execution/testSupport/conversationModelConsent';
import { prepareUpcomingVisitQuestionContext } from '../localContext';
import { now } from '../testSupport/persistenceFixtures';
import { makeProvider, selectedOption } from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
// The test runner has no lazy module load; the module itself stays the same.
jest.mock('../secureDatabaseLoader', () => ({
  loadSecureDatabaseModule: async () =>
    require('../../../storage/secureDatabase'),
}));
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend:
    require('../../../memory/testSupport/storedMemoryKinds').statementFirstEmbedding(),
}));

const recipient = 'Synthetic recipient';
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
  JSON.stringify({
    type: 'result',
    value: {
      status: 'suggestions',
      questions: [
        '지난번에 확인하려던 변화를 어떻게 살펴보면 좋을까요?',
        '예전에 진료받은 내용을 다시 말씀드려도 될까요?',
        '다음 진료 전까지 기록해 두면 좋은 점이 있을까요?',
      ].map(questionText => ({
        kind: 'confirmed_fact',
        questionText,
        rationale: '저장된 기억에 확인할 내용이 있어요.',
        priority: 'routine',
        evidenceIds: ['evidence-1'],
      })),
    },
  }),
];

beforeEach(() => {
  jest.useFakeTimers({
    now: Date.parse(now),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'queueMicrotask',
      'setTimeout',
      'clearTimeout',
    ],
  });
});
afterEach(() => jest.useRealTimers());

async function ask(boundary: 'on-device' | 'selected-context-remote') {
  const prepared = await prepareUpcomingVisitQuestionContext({
    now,
    maxEvidenceItems: 5,
  });
  if (prepared.status !== 'ready') throw new Error('Missing appointment');
  const { provider, requests } = makeProvider(outputs);
  const { option, selection } = selectedOption(provider, boundary);
  const searched: unknown[] = [];
  const result = await runVisitQuestionWorkflow({
    prepared: {
      ...prepared,
      async searchEvidence(...args) {
        const found = await prepared.searchEvidence(...args);
        searched.push(found.batch);
        return found;
      },
    },
    selection,
    providerOptions: [option],
    recipient,
    consent: conversationModelConsent(selection, recipient, 'saved-results'),
  });
  return { result, requests, searched };
}

test.each([1, 14])(
  'Visit Questions never looks up a statement, with %i of them stored',
  async statements => {
    const f = await openStoredMemoryKinds(database => {
      mockDatabase = database;
    }, statements);
    try {
      const before = await f.stored();
      const external = await ask('selected-context-remote');
      expect(external.requests).toHaveLength(2);
      expect(memoryKindsIn(external.requests)).toEqual(['history', 'question']);
      const local = await ask('on-device');
      expect(memoryKindsIn(local.requests)).toEqual(['history', 'question']);
      expect(external.searched).toHaveLength(1);
      expect(local.searched).toEqual(external.searched);
      // Using the allowed memories still ends in a normal result.
      expect([external.result.status, local.result.status]).toEqual([
        'ready',
        'ready',
      ]);
      expect(await f.stored()).toEqual(before);
    } finally {
      await f.close();
    }
  },
);
