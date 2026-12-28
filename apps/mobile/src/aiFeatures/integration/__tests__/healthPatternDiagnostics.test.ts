import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  modelToolCall,
  observedHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';

const installDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

test('a rejected answer leaves only closed reason codes', async () => {
  const report = jest.fn();
  installDiagnostics({ enabled: true, report });
  const observed = observedHealthPatternTools();
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: async input => {
      const shared = await observed.source(input);
      return {
        ...shared,
        // A read that ignores the question period fails the shared check.
        tools: shared.tools.map(tool => ({
          ...tool,
          search: async () => ({
            items: [],
            conflicts: [],
            coverage: [
              {
                sourceKind: tool.sourceKind,
                searchedSourceIds: [],
                gaps: ['synthetic private gap'],
                truncated: true,
                resultLimit: 6,
                returnedCount: 0,
              },
            ],
          }),
        })),
      };
    },
  });
  f.generate.mockResolvedValueOnce(
    modelToolCall(appDataReads.personal, 'synthetic private query'),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toEqual({ status: 'failed', kind: 'retrieval_failed' });
  expect(
    report.mock.calls.filter(([feature]) => feature === 'health_pattern'),
  ).toEqual([
    ['health_pattern', 'validation', 'task_read_rejected'],
    ['health_pattern', 'workflow', 'invalid_output'],
  ]);
  expect(JSON.stringify(report.mock.calls)).not.toContain('private');
});
