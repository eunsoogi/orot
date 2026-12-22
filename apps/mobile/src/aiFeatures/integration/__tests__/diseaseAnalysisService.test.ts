import { createAiFeatureServices } from '../featureServices';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { diseaseHypothesisTask } from '../../../diseaseHypotheses/task';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { workflowOptions } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import * as persistence from '../symptomSummaryPersistence';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

test('offers the shared Conversation tools to Disease Possibility and keeps record reads lazy', async () => {
  const source = localData([]);
  const diseaseRunner = jest
    .fn<
      ReturnType<typeof runDiseaseHypothesisAnalysis>,
      Parameters<typeof runDiseaseHypothesisAnalysis>
    >()
    .mockResolvedValue({
      status: 'incomplete_inventory',
      reason: 'unavailable',
    });
  const services = createAiFeatureServices(consent, {
    selectedAi: {
      selectionStore: selectionStore({
        providerId: apple.provider.id,
        modelId: apple.modelId,
      }),
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => source.data,
    diseaseRunner,
  });
  expect(services).not.toHaveProperty('summarizeSymptoms');
  await services.generateDiseaseHypotheses();
  expect(diseaseRunner.mock.calls[0]).toHaveLength(5);
  expect(diseaseRunner.mock.calls[0]?.[4]?.taskType).toBe(
    diseaseHypothesisTask.taskType,
  );
  expect(source.data.readCandidates).not.toHaveBeenCalled();
  expect(source.data.loadCurrentChunks).not.toHaveBeenCalled();
  const sharedPersonal = toolsFor(
    undefined,
    source.data,
    new LocalEvidenceReferenceRegistry(),
    6,
    true,
    'rag',
  ).find(tool => tool.id === 'local-personal-records');
  expect(sharedPersonal).toBeDefined();
  expect(
    diseaseRunner.mock.calls[0]?.[0].tools.find(
      tool => tool.id === 'local-personal-records',
    )?.inputSchema,
  ).toEqual(sharedPersonal?.inputSchema);
});

test('routes Disease Possibility through the durable save boundary with the search limit', async () => {
  const result = await runMultiAgentWorkflow({
    ...workflowOptions(),
    task: diseaseHypothesisTask,
  });
  expect(result.status).toBe('result');
  const outcome = { status: 'workflow' as const, result };
  type Save = ReturnType<
    typeof persistence.createSymptomSummaryPersistence
  >['save'];
  const save = jest.fn<ReturnType<Save>, Parameters<Save>>(
    async value => value,
  );
  const factory = jest
    .spyOn(persistence, 'createSymptomSummaryPersistence')
    .mockReturnValue({
      history: { list: async () => [], read: async () => null },
      readCommittedStatus: async () => null,
      save,
    });
  try {
    const source = localData([]);
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => source.data,
      diseaseRunner: jest.fn(async () => outcome),
    });
    const analysis = await services.generateDiseaseHypotheses();
    expect(save).toHaveBeenCalledTimes(1);
    expect(analysis).toBe(save.mock.calls[0]?.[0]);
    expect(analysis.status).toBe('workflow');
    if (analysis.status !== 'workflow' || analysis.result.status !== 'result')
      throw new Error('Expected a saved result');
    expect(analysis.result.value.hypotheses[0]?.summary).toBe(
      result.status === 'result'
        ? result.value.hypotheses[0]?.summary
        : undefined,
    );
    expect(
      analysis.result.value.hypotheses[0]?.missingData.join(' '),
    ).toContain('공개 웹검색을 사용할 수 없어');
  } finally {
    factory.mockRestore();
  }
});
