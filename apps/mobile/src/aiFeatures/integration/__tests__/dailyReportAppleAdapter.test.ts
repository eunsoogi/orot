import { streamFromComplete } from '../testSupport/streamFromComplete';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { anthropicRequestBody } from '../../../providers/apiKey/anthropicRequestBody';
import { geminiRequestBody } from '../../../providers/apiKey/geminiRequestBody';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { buildTaskRequest } from '../../../../../../packages/agent-runtime/src/multiAgent/requests';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import { createDailyReportTask } from '../dailyReportTask';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type { TaskResponderInput } from '@orot/agent-runtime';
import { HealthObservationSchema } from '@orot/domain';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { createRecordRepository } from '@orot/storage';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { createDailyReportService } from '../dailyReportService';
import type { SelectedAiResolution } from '../provider';

test.each([false, true])(
  'typed Apple response reaches the protected Daily Report boundary (invalid = %s)',
  async invalid => {
    return withMigratedDatabase(async connection => {
      await createRecordRepository(connection.database).put(
        'health_observation',
        HealthObservationSchema.parse({
          id: 'sample',
          effectiveAt: '2035-01-01T01:00:00Z',
          recordedAt: '2035-01-01T01:00:00Z',
          ingestedAt: '2035-01-01T01:00:00Z',
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          observationKind: 'measurement',
          concept: 'heart_rate',
          value: { kind: 'quantity', amount: 72, unit: 'count/min' },
        }),
      );
      const bridge = new FakeNativeBridge();
      const response = {
        text: '',
        structuredOutput: {
          type: 'result',
          value: { indexes: [invalid ? 9999 : 0] },
        },
        toolCalls: [],
        finishReason: 'complete' as const,
      };
      bridge.generated = response;
      const stream = streamFromComplete(bridge);
      const provider = new AppleFoundationModelsProvider(bridge);
      const selection: SelectedAiResolution = {
        status: 'ready',
        provider,
        modelId: 'synthetic',
        recipient: 'on-device',
        remoteProcessing: false,
        selection: { providerId: provider.id, modelId: 'synthetic' },
        option: {
          provider,
          modelId: 'synthetic',
          displayName: 'Apple',
          privacyBoundary: 'on-device',
          availability: { status: 'available' },
        },
      };
      const service = createDailyReportService({
        database: connection.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'run',
        resolveSelected: async () => selection,
        consent: { authorize: async () => 'authorized' },
      });
      const result = await service({
        timeZone: 'UTC',
        scope: {},
        mode: { kind: 'reuse_or_generate' },
        signal: new AbortController().signal,
      });
      expect(bridge.generateCount).toBe(1);
      expect(stream).toHaveBeenCalledTimes(1);
      if (invalid) {
        expect(result).toMatchObject({
          status: 'failed',
          code: 'malformed_output',
        });
        return;
      }
      expect(result.status).toBe('completed');
      if (result.status !== 'completed')
        throw new Error('Synthetic Apple generation failed');
      expect(result.report.observations[0]?.text).toContain('72 회/분');
    });
  },
);

test('the shared Daily result contract reaches native schemas and the prompt-only adapter', async () => {
  const task = createDailyReportTask({
    reportContext: {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      generationCutoff: '2035-01-01T12:00:00Z',
    },
    facts: () => [
      { fact: { text: 'synthetic evidence' }, evidenceIds: ['e0'] },
    ],
    allowAnalysis: () => true,
  });
  const input: TaskResponderInput = {
    request: 'Generate the Daily report.',
    evidence: { items: [], coverage: [], conflicts: [] },
    research: {
      canRequestEvidence: false,
      candidateTools: [],
      allowedScope: { sourceKinds: ['personal_record'] },
      remainingModelCalls: null,
      remainingToolCalls: null,
      remainingResearchCycles: null,
    },
  };
  const budget = analysisWorkflowBudget({});
  const build = (structuredOutput: boolean) =>
    buildTaskRequest(
      new InMemoryFakeLanguageModelProvider({
        capabilities: { structuredOutput },
      }),
      task,
      input,
      budget,
    );
  const structured = await build(true);
  const legacy = await build(false);
  if (structured.status !== 'ready' || legacy.status !== 'ready')
    throw new Error('Missing shared Daily request');
  const { request } = structured;
  const format = request.responseFormat;
  expect(format?.name).toBe('task_response');
  expect(legacy.request.responseFormat).toBeUndefined();
  const instruction = legacy.request.messages.at(-1);
  if (instruction?.role !== 'user' || typeof instruction.content !== 'string')
    throw new Error('Missing prompt-only contract');
  expect(JSON.parse(instruction.content).responseSchema).toMatchObject({
    properties: { value: expect.objectContaining({ required: ['indexes'] }) },
  });
  expect(legacy.request.messages.slice(1, -1)).toEqual(
    request.messages.slice(1),
  );
  expect(serializeAppleRequest(request).nativeResponseSchema?.kind).toBe(
    'object',
  );
  expect(geminiRequestBody(request).generationConfig).toMatchObject({
    responseJsonSchema: format?.schema,
  });
  expect(
    anthropicRequestBody('synthetic', request).output_config,
  ).toMatchObject({
    format: {
      schema: {
        required: ['type', 'value'],
        properties: {
          value: {
            required: ['indexes'],
            properties: {
              indexes: { type: 'array' },
              analysis: {
                items: {
                  anyOf: [
                    { properties: { kind: { enum: ['interpretation'] } } },
                    { properties: { kind: { enum: ['action'] } } },
                  ],
                },
              },
            },
          },
        },
      },
    },
  });
});
