import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  fixture as conversationFixture,
  response,
} from '../../../ragConversation/testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input as possibilityInput,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

const window = (from: number) => ({
  fromInclusive: new Date(from).toISOString(),
  toExclusive: new Date(from + 86_400_000).toISOString(),
  timeZone: 'UTC',
});
const emptyDay = (read: number) =>
  window(Date.UTC(2025, 0, 1) + read * 86_400_000);

async function withPeriodTool(
  check: (
    tool: EvidenceSearchTool,
    registry: LocalEvidenceReferenceRegistry,
  ) => Promise<void>,
) {
  const fixture = await visitHealthFixture();
  const registry = new LocalEvidenceReferenceRegistry();
  try {
    await check(createHealthContextTool(fixture.read, registry), registry);
  } finally {
    fixture.close();
  }
}

test('the period reader states when another period adds nothing', () =>
  withPeriodTool(async tool => {
    const search = async (
      value: ReturnType<typeof window>,
      operationRunId = 'synthetic-run',
    ) => {
      const batch = await tool.search({
        operationRunId,
        operationKey: 'tool-1',
        input: { window: value, topics: ['measurements'] },
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 8,
        maxPayloadBytes: 64 * 1024,
        signal: new AbortController().signal,
      });
      if ('status' in batch) throw new Error('Unexpected consent request.');
      expect(batch.items).toHaveLength(1);
      return batch.coverage.map(row => row.noNewFindings);
    };
    expect(await search(emptyDay(1))).toEqual([undefined]);
    expect(await search(emptyDay(2))).toEqual([true]);
    expect(await search(periodWindow)).toEqual([undefined]);
    expect(await search(periodWindow)).toEqual([true]);
    // Another run starts without the findings of this one.
    expect(await search(periodWindow, 'another-run')).toEqual([undefined]);
  }));

test.each([false, true])(
  'Disease Possibility keeps distinct periods and reuses a checked unchanged period (remote=%s)',
  remoteProcessing =>
    withPeriodTool(async (reader, registry) => {
      const findings: unknown[] = [];
      const tool: EvidenceSearchTool = {
        ...reader,
        search: async (request, execution) => {
          const batch = await reader.search(request, execution);
          findings.push(
            'status' in batch
              ? batch.status
              : batch.coverage.map(row => row.noNewFindings),
          );
          return batch;
        },
      };
      // First check three distinct empty days. Then request the previously checked
      // unchanged second day again, rather than making another physical read.
      const limit = 12;
      const { options, generate } = conversationFixture();
      generate
        .mockReset()
        .mockImplementation(async (request: LanguageModelRequest) => {
          const wanted = findings.length < limit;
          if (
            JSON.stringify(request.messages[0]).includes(
              'Pick one available read',
            )
          )
            return response(
              wanted ? { tool: tool.id } : { decision: 'ready_to_finalize' },
            );
          if (wanted && request.tools?.length)
            return providerSuccess({
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: `period-${findings.length}`,
                  name: tool.id,
                  arguments: {
                    window: emptyDay(
                      findings.length >= 3 ? 2 : findings.length + 1,
                    ),
                    topics: ['measurements'],
                  },
                },
              ],
            });
          return response({
            type: 'result',
            value: { answerKind: 'grounded', answer },
            citations: ['synthetic-evidence'],
          });
        });
      const { workflow } = options;
      const result = await runRagConversationTurn({
        ...options,
        question: possibilityInput.request,
        entryIntent: 'possibilities',
        explicitPossibilityChoice: true,
        resolveLocalEvidenceIdentity: reference => registry.resolve(reference),
        workflow: {
          ...workflow,
          tools: [tool],
          provider: {
            ...workflow.provider,
            capabilities: {
              ...workflow.provider.capabilities,
              toolCalling: true,
            },
          },
          execution: {
            ...workflow.execution,
            remoteProcessing,
            allowedScope: {
              sourceKinds: ['external_medical', 'personal_record'],
            },
            budget: analysisWorkflowBudget({}),
          },
        },
      });
      expect(findings).toEqual([[undefined], [true], [true]]);
      expect(result).toMatchObject({ status: 'answer' });
    }),
);
