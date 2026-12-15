import { jsonByteLength } from '../evidenceUtils';
import {
  nativeToolParameterSchema,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID, APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { healthSummaryTaskForProvider } from '../../../diseaseHypotheses/partitionedSymptomSummaryTask';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  toolsForProvider,
  localOnlyHealthSummaryTask,
} from '../localOnlyHealthSummaryTask';

test('uses one compact private Summary policy without advertising tools the service does not offer', () => {
  const local = localOnlyHealthSummaryTask(APPLE_PROVIDER_ID);
  const pcc = localOnlyHealthSummaryTask(APPLE_PCC_PROVIDER_ID);
  const standalone = healthSummaryTaskForProvider(APPLE_PCC_PROVIDER_ID);
  expect(local.systemPrompt).toBe(pcc.systemPrompt);
  expect(jsonByteLength(local.systemPrompt)).toBeLessThan(
    Math.floor(jsonByteLength(standalone.systemPrompt) * 0.65),
  );
  expect(local.systemPrompt).toContain('local-health-context');
  expect(local.systemPrompt).toContain('local-medical-documents');
  expect(local.systemPrompt).toContain('all applicable requested topics');
  expect(local.systemPrompt).toContain('Stop at sufficient coverage');
  expect(local.systemPrompt).toContain(
    'Document title and confirmed exam date, not import date',
  );
  expect(local.systemPrompt).toContain(
    'Keep retrieval/consent failure distinct from checked-empty',
  );
  expect(local.systemPrompt).toContain(
    'Do not speculate about missing or unreliable records',
  );
  expect(local.systemPrompt).not.toMatch(
    /personal-record tool|health_overview|related general concepts/,
  );
  expect(local.systemPrompt).toContain(
    'omit bounds for all imported history unless requested',
  );
  expect(local.systemPrompt).toContain('No diagnosis');
  expect(local.requiredToolEvidenceKinds).toEqual(['personal_record']);
  expect(local.allowBoundedExternalEvidence).toBe(false);
  expect(pcc.requiredToolEvidenceKinds).toEqual(['personal_record']);
  expect(pcc.allowBoundedExternalEvidence).toBe(false);
  expect(standalone.systemPrompt).toContain('health_overview');
});

test('only rewrites on-device tool descriptions, not scope, schema or call ports', () => {
  const health: EvidenceSearchTool = {
    id: 'local-health-context',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Synthetic original health tool description',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    search: async () => ({ items: [], coverage: [], conflicts: [] }),
  };
  const document = {
    ...health,
    id: 'local-medical-documents',
    description: 'Synthetic original document tool description',
  };
  expect(
    toolsForProvider(
      { provider: { id: APPLE_PCC_PROVIDER_ID } },
      health,
      document,
    ),
  ).toEqual([health, document]);
  const local = toolsForProvider(
    { provider: { id: APPLE_PROVIDER_ID } },
    health,
    document,
  );
  for (const [index, original] of [health, document].entries()) {
    expect(local[index].description).not.toBe(original.description);
    expect({ ...local[index], description: original.description }).toEqual(
      original,
    );
    expect(local[index].inputSchema).toBe(original.inputSchema);
    expect(local[index].search).toBe(original.search);
    expect(local[index].parseInput).toBe(original.parseInput);
  }
});

test('omits prose outputInstructions and repeated selector boilerplate on source-bound Apple summary turns', () => {
  const task = localOnlyHealthSummaryTask(APPLE_PROVIDER_ID);
  const evidenceItem = {
    sourceKind: 'personal_record' as const,
    sourceId: 'hc-1',
    sourceRevision: 'rev-1',
    evidenceId: 'hc-1',
    evidenceRevision: 'rev-1',
    locator: { kind: 'health_context_period' },
    reviewState: 'unreviewed' as const,
    content:
      'health_context: ' +
      JSON.stringify({
        topic: 'measurements',
        calendarDays: 7,
        quantities: [
          {
            concept: 'heart_rate',
            unit: 'count/min',
            sensorSeries: 1,
            meanOfRecordedDailyMeans: 72,
            recordedDays: 5,
            sampleCount: 10,
          },
        ],
      }),
    effectiveTime: '2026-12-01T00:00:00Z',
  };
  const input = {
    request: '건강 기록 요약',
    evidence: { items: [evidenceItem], coverage: [], conflicts: [] },
  };
  const messages = task.createMessages(input);
  const joined = messages
    .map(message =>
      message.role !== 'tool' && typeof message.content === 'string'
        ? message.content
        : '',
    )
    .join('\n');
  expect(joined).toContain('source_bound_statistic_selections');
  expect(joined).not.toContain('outputInstructions');
  expect(joined).not.toContain(
    'Public medical explanations are generated separately',
  );

  const schema = nativeToolParameterSchema(task.createResultSchema!(input));
  const native = serializeAppleRequest({
    messages: [{ role: 'system', content: task.systemPrompt }, ...messages],
    responseFormat: { name: 'HealthSummary', schema },
  });
  const wire = JSON.stringify(native.nativeResponseSchema);
  expect(wire).toContain('quantities[0]: heart_rate, sensor 1');
  expect(wire).not.toContain(
    'Values, units and coverage are bound from this source locally.',
  );
});
