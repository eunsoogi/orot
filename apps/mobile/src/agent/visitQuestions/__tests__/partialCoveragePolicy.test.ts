import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

test('keeps exact source-linked questions without a rewrite when visit coverage has gaps', async () => {
  const prepared = preparedContext();
  const preparedWithGap = {
    ...prepared,
    searchEvidence: async (
      ...args: Parameters<typeof prepared.searchEvidence>
    ) => {
      const supplemental = await prepared.searchEvidence(...args);
      return {
        ...supplemental,
        batch: {
          ...supplemental.batch,
          coverage: supplemental.batch.coverage.map(entry => ({
            ...entry,
            gaps: ['Synthetic source unavailable'],
          })),
        },
      };
    },
  };
  const outputs = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
  );
  const { provider, requests } = makeProvider(outputs);
  const { selection, option } = selectedOption(provider, 'on-device');
  const result = await runVisitQuestionWorkflow({
    prepared: preparedWithGap,
    selection,
    providerOptions: [option],
  });
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error('Expected questions');
  expect(requests).toHaveLength(2);
  expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
  expect(result.questions).toHaveLength(3);
  for (const question of result.questions) {
    expect(question.kind).toBe('confirmed_fact');
    expect(question.citations).toEqual([prepared.supplementalEvidence]);
  }
});
