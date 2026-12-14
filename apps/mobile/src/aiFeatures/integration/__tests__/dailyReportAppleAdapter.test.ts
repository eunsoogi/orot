import { anthropicRequestBody } from '../../../providers/apiKey/anthropicRequestBody';
import { geminiRequestBody } from '../../../providers/apiKey/geminiRequestBody';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { HealthObservationSchema } from '@orot/domain';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { createDailyReportService } from '../dailyReportService';
import type { SelectedAiResolution } from '../provider';

test.each([false, true])(
  'typed Apple response reaches the protected Daily Report boundary (invalid = %s)',
  async invalid => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(connection.database);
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
        structuredOutput: { indexes: [invalid ? 9999 : 0] },
        toolCalls: [],
        finishReason: 'complete' as const,
      };
      bridge.packets = [
        { type: 'snapshot', text: response.text },
        { type: 'completed', response },
      ];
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
      if (invalid) {
        expect(result).toMatchObject({
          status: 'failed',
          code: 'malformed_output',
        });
        return;
      }
      expect(result.status).toBe('completed');
      if (result.status !== 'completed')
        throw new Error('Synthetic Apple stream failed');
      expect(result.report.observations[0]?.text).toContain('72 회/분');
    } finally {
      connection.close();
    }
  },
);

test('one Daily response contract flows through structured adapters and the legacy prompt', () => {
  const facts = [{ text: 'synthetic evidence' }];
  const request = buildDailyReportModelRequest({
    facts,
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  const legacy = buildDailyReportModelRequest({
    facts,
    selected: { provider: { capabilities: { structuredOutput: false } } },
  });
  expect(legacy.messages).toEqual(request.messages);
  expect(legacy.responseFormat).toBeUndefined();
  expect(request.responseFormat?.schema.properties).toHaveProperty('indexes');
  expect(serializeAppleRequest(request).nativeResponseSchema?.kind).toBe(
    'object',
  );
  expect(geminiRequestBody(request).generationConfig).toMatchObject({
    responseJsonSchema: request.responseFormat?.schema,
  });
  expect(
    anthropicRequestBody('synthetic', request).output_config,
  ).toMatchObject({
    format: {
      schema: {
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
  });
});
