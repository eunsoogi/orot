import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  periodWindow,
  visitHealthFixture,
} from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { runDiseaseHypothesisAnalysis } from '../task';
import { hypothesis, workflowOptions } from '../testSupport/taskTestSupport';

test.each(['current', 'foreign', 'stale', 'cancelled'] as const)(
  'keeps one native evidence receipt with exact protected binding: %s',
  async mode => {
    const fixture = await visitHealthFixture();
    const controller = new AbortController();
    try {
      const options = workflowOptions();
      const registry = new LocalEvidenceReferenceRegistry();
      const tool = createHealthContextTool(fixture.read, registry, 'disease');
      const requests: LanguageModelRequest[] = [];
      let evidenceId: string | undefined;
      const result = await runDiseaseHypothesisAnalysis(
        {
          ...options,
          initialEvidence: { items: [], coverage: [], conflicts: [] },
          execution: {
            ...options.execution,
            remoteProcessing: false,
            allowedScope: { sourceKinds: ['personal_record'] },
          },
          provider: {
            ...options.provider,
            capabilities: {
              ...options.provider.capabilities,
              toolCalling: true,
              structuredOutput: true,
            },
            generate: async request => {
              requests.push(request);
              if (requests.length === 1)
                return providerSuccess({
                  text: '',
                  toolCalls: [
                    {
                      id: 'period-receipt',
                      name: tool.id,
                      arguments: {
                        window: periodWindow,
                        topics: ['measurements'],
                      },
                    },
                  ],
                  finishReason: 'tool_calls',
                });
              const id =
                mode === 'foreign' ? 'unregistered-evidence' : evidenceId;
              if (!id) throw new Error('Missing admitted evidence');
              const output = {
                type: 'result',
                value: {
                  hypotheses: [hypothesis({ supportingEvidence: [id] })],
                },
                citations: [id],
              };
              return providerSuccess({
                text: JSON.stringify(output),
                structuredOutput: output,
                toolCalls: [],
                finishReason: 'complete',
              });
            },
          },
          tools: [
            {
              ...tool,
              async search(request) {
                const batch = await tool.search(request);
                if ('status' in batch) return batch;
                evidenceId = batch.items[0]?.evidenceId;
                if (mode === 'stale')
                  await fixture.records.put('health_observation', {
                    ...fixture.observation,
                    value: { kind: 'quantity', amount: 81, unit: 'count/min' },
                  });
                if (mode === 'cancelled') controller.abort();
                return batch;
              },
            },
          ],
          revalidateEvidence: (references, signal) =>
            registry.revalidateEvidence(references, signal),
        },
        undefined,
        { signal: controller.signal },
        item => registry.resolve(item),
      );
      if (result.status !== 'workflow')
        throw new Error('Expected workflow result');
      if (mode === 'cancelled' || mode === 'stale') {
        expect(requests).toHaveLength(1);
        expect(result.result.status).toBe(
          mode === 'cancelled' ? 'cancelled' : 'stale_evidence',
        );
        return;
      }
      expect(requests).toHaveLength(2);
      const resumed = requests[1]!;
      expect(
        resumed.messages.find(message => message.role === 'tool'),
      ).toMatchObject({
        role: 'tool',
        toolCallId: 'period-receipt',
        result: {
          contentLocation: 'current_task_messages',
          evidenceIds: [evidenceId],
        },
      });
      expect(
        JSON.stringify(resumed).match(/meanOfRecordedDailyMeans/g),
      ).toHaveLength(1);
      if (mode === 'foreign') {
        expect(result.result.status).toBe('invalid_output');
      } else {
        expect(result.result.status).toBe('result');
        if (result.result.status === 'result') {
          const [citation] = result.result.citations;
          expect(citation?.evidenceId).toBe(evidenceId);
          expect(registry.resolve(citation!)?.locator).toMatchObject({
            kind: 'health_context_period',
            topic: 'measurements',
            window: periodWindow,
          });
        }
      }
    } finally {
      fixture.close();
    }
  },
);
