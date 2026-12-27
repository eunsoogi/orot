import {
  providerSuccess,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { localData } from '../testSupport/featureServiceFixtures';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';
import {
  modelToolCall,
  observedHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';

/** The app compares every record of the period itself. A read of the model that
 * returned only its best matches cannot make that comparison incomplete. */
test.each([
  [
    'a ranked read that left records out',
    { truncated: true, selectionMethod: 'ranked_retrieval' as const },
    [],
    { status: 'ready', presentation: 'difference-first' },
  ],
  [
    'a read that reports a gap',
    { gaps: ['Synthetic gap'] },
    [],
    { status: 'ready', presentation: 'difference-first' },
  ],
  ['a read with a conflict', {}, ['Synthetic conflict'], { status: 'failed' }],
])('%s', async (_name, coverage, conflicts, expected) => {
  const observed = observedHealthPatternTools();
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: async input => {
      const shared = await observed.source(input);
      return {
        ...shared,
        tools: shared.tools.map(tool => ({
          ...tool,
          async search(request, runtime) {
            const batch = await tool.search(request, runtime);
            if ('status' in batch) return batch;
            return {
              ...batch,
              conflicts,
              coverage: batch.coverage.map(row => ({ ...row, ...coverage })),
            };
          },
        })),
      };
    },
  });
  f.generate.mockResolvedValueOnce(
    modelToolCall(appDataReads.personal, 'synthetic steps'),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toMatchObject(expected);
  expect(f.generate).toHaveBeenCalledTimes(2);
});

/** Saved AI results have no place in the selected period. The tools stay
 * offered (#3937), so asking for one must answer instead of ending the run. */
test.each([
  [appDataReads.generated, { query: 'synthetic' }],
  [appDataReads.conversation, { query: 'synthetic' }],
  [appDataReads.research, { query: 'synthetic' }],
  [appDataReads.personalSource, { evidenceId: 'e1' }],
  [appDataReads.memorySource, { evidenceId: 'e1' }],
])('the answer step continues after asking for %s', async (name, args) => {
  const discovery = jest.fn(async () => {
    throw new Error('A saved result must not be read for a period.');
  });
  const observed = observedHealthPatternTools({
    ...localData([]).data,
    summaryArtifactDiscovery: discovery,
    conversationArtifactDiscovery: discovery,
    researchArtifactDiscovery: discovery,
  });
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: observed.source,
  });
  f.generate.mockResolvedValueOnce(
    providerSuccess<LanguageModelResponse>({
      text: '',
      toolCalls: [{ id: 'call-1', name, arguments: args }],
      finishReason: 'tool_calls',
    }),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toMatchObject({
    status: 'ready',
    presentation: 'difference-first',
  });
  expect(observed.returned).toEqual([0]);
  expect(discovery).not.toHaveBeenCalled();
  expect(JSON.stringify(f.generate.mock.calls[1]?.[0])).toContain(
    'saved_results_not_in_requested_period',
  );
});
