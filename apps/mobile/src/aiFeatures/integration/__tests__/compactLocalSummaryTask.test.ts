import { localSummaryOption } from '../../../providers/testSupport/summaryOptions';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';
import { symptomSummaryTaskForProvider } from '../../../diseaseHypotheses/partitionedSymptomSummaryTask';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { publicSummaryTask } from '../publicSummaryTask';

test('bounded on-device summaries distinguish a retained web explanation from published literature', () => {
  const base = symptomSummaryTaskForProvider({
    ...localSummaryOption,
    provider: testOnDeviceProvider(),
  });
  const task = publicSummaryTask(base, {
    budget: { contextProfile: 'analysis_8k', contextWindowTokens: 4096 },
    remoteProcessing: false,
    authorizedPublicContext: false,
  });
  expect(task.stageNativeInitialReadOnBudgetOverflow).toBe(true);
  expect(task.nativeToolDescriptions?.[appDataReads.research]).toBe(
    'Read saved public research.',
  );
  expect(task.systemPrompt).toContain(
    'Separate saved public context from personal facts',
  );
  expect(task.systemPrompt).toContain(
    'linked AI web explanations are not papers; Europe PMC is literature',
  );
  expect(task.systemPrompt).toContain(
    'Use publication date, not retrieval date',
  );
  expect(task.createMessages).toBe(base.createMessages);
  expect(task.createResultSchema).toBe(base.createResultSchema);
  expect(task.validateResult).toBe(base.validateResult);
});
