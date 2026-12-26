import '../../../../test-support/mocks/unlockedDevice';
import type { SqlDatabase } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  makeProvider,
  selectedOption,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import type { AiFeatureLocalData } from '../localData';
import { createAiFeatureServices } from '../featureServices';
import {
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';
let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);

test('Conversation invokes the shared document reader and validates a real imported SQLite citation', async () => {
  const f = createHealthEvidenceTestDatabase();
  const document = syntheticCheckupDocument();
  mockDatabase = f.database;
  try {
    await prepareBorrowedDatabase(f.database);
    // The app has its deletion marks before any read.
    await f.database.transaction(installAgentMemorySchema);
    await saveSyntheticDocument(
      f.database,
      document,
      '2035-02-20T00:00:00+09:00',
    );
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      ...createLocalEvidenceData(f.database),
      repository: createLocalHealthEvidenceRepository(f.database),
      rag: passThroughRag,
    };
    const { provider, requests } = makeProvider([
      JSON.stringify({
        text: '',
        toolCalls: [
          {
            id: 'read-import',
            name: appDataReads.documents,
            arguments: { query: '검사 결과' },
          },
        ],
        finishReason: 'tool_calls',
      }),
      JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: '공복혈당 101 mg/dL이 기록되어 있어요.',
        },
        citations: ['e1'],
      }),
    ]);
    const { option, selection } = selectedOption(provider, 'on-device');
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const literature = {
      search: jest.fn(async () => ({ status: 'empty' as const })),
    };
    const signal = new AbortController().signal;
    const features = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore(selection),
        loadAppleOption: async () => option,
      },
      loadLocalData: async () => data,
      externalEvidence: literature,
      externalQueryConsent: { authorize: async () => 'denied' },
      createOperationRunId: () => 'synthetic-imported-document',
    });
    const result = await features.sendRagMessage(
      '검사 결과를 알려 주세요',
      [],
      signal,
    );
    if (result.status !== 'answer') throw new Error(JSON.stringify(result));
    expect(result.answer).toContain('101 mg/dL');
    expect(result.citations).toHaveLength(1);
    const citation = result.citations[0]!;
    expect(features.resolveSource(citation)).toMatchObject({
      sourceId: document.id,
      sourceKind: 'personal_record',
    });
    expect(await features.readSource(citation, signal)).toMatchObject({
      status: 'available',
    });
    expect(requests[0]?.tools?.map(tool => tool.name)).toContain(
      appDataReads.documents,
    );
    expect(JSON.stringify(requests)).not.toContain(document.id);
    expect(literature.search).not.toHaveBeenCalled();
  } finally {
    mockDatabase = undefined;
    f.close();
  }
});
