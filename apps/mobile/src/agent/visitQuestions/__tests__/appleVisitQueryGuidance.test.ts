import { conversationSettingsPermissions } from '../../execution/conversationSettingsPermissions';
import { conversationToolLabel } from '../../../ragConversation/conversationToolLabels';
import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from '../evidenceTools';

test('Apple and portable Visit tools use shared query bounds and names', () => {
  const searchEvidence = jest.fn(async () => {
    throw new Error('Schema inspection must not read a source.');
  });
  const options = {
    aliases: createVisitQuestionEvidenceAliases({
      items: [],
      coverage: [],
      conflicts: [],
    }),
    searchEvidence,
    initialEvidenceCount: 0,
    maxEvidenceItems: 5,
  };
  const unchanged = createVisitQuestionEvidenceSearchTools(options);
  const guided = createVisitQuestionEvidenceSearchTools({
    ...options,
    onDevice: true,
    toolCalling: true,
  });
  expect(guided.map(tool => tool.id)).toEqual([
    'local-personal-records',
    'local-reviewed-memory',
    'local-medical-documents',
  ]);
  const native = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Synthetic Visit request' }],
    tools: conversationToolDefinitionsForProvider(
      guided,
      APPLE_PROVIDER_CAPABILITIES,
    ),
    toolChoice: 'required',
  });
  expect(native.nativeTools).toHaveLength(3);
  for (const item of native.nativeTools) {
    expect(item.parameters).toMatchObject({
      kind: 'object',
      properties: [
        {
          name: 'query',
          optional: false,
          schema: { kind: 'string' },
        },
      ],
    });
  }
  for (const tool of unchanged) {
    expect(tool.inputSchema).toHaveProperty('properties.query.minLength', 1);
    expect(tool.inputSchema).not.toHaveProperty('properties.query.description');
  }
  for (const tool of [...guided, ...unchanged]) {
    expect(tool.parseInput({ query: '수면' })).toEqual({ query: '수면' });
    expect(tool.parseInput({ query: ' 잠 ' })).toEqual({ query: '잠' });
    expect(tool.parseInput({ query: '수면', window: null })).toBeUndefined();
    expect(tool.parseInput({ query: '가'.repeat(1001) })).toBeUndefined();
  }
  expect(searchEvidence).not.toHaveBeenCalled();
});

test('Visit rejects undeclared and unconsented searches before dispatch', async () => {
  const searchEvidence = jest.fn(async () => {
    throw new Error('Unexpected read');
  });
  const options = {
    aliases: createVisitQuestionEvidenceAliases({
      items: [],
      coverage: [],
      conflicts: [],
    }),
    searchEvidence,
    initialEvidenceCount: 0,
    maxEvidenceItems: 5,
  };
  const [record] = createVisitQuestionEvidenceSearchTools(options);
  const forbidden = [
    'visit-question-obsolete',
    'public-web-search',
    'europe-pmc-publication-search',
  ];
  const tools = createVisitQuestionEvidenceSearchTools({
    ...options,
    generatedTools: forbidden.map(id => ({ ...record!, id })),
  });
  expect(tools.some(tool => tool.id.startsWith('visit-question-'))).toBe(false);
  for (const tool of tools) {
    expect(forbidden).not.toContain(tool.id);
    for (const allowedScope of [
      { sourceKinds: [tool.sourceKind], sourceIds: ['other'] },
      {
        sourceKinds: [tool.sourceKind],
        timeRange: {
          fromInclusive: '2026-01-01T00:00:00Z',
          toExclusive: '2026-01-02T00:00:00Z',
        },
      },
      { sourceKinds: ['generated_artifact' as const] },
    ]) {
      const outcome = await tool.search({
        operationRunId: 'synthetic',
        operationKey: 'scope',
        allowedScope,
        input: { query: '수면' },
        signal: new AbortController().signal,
        resultLimit: 1,
        maxPayloadBytes: 4000,
      });
      expect(outcome).toMatchObject({
        items: [],
        conflicts: [],
        coverage: [
          expect.objectContaining({
            sourceKind: tool.sourceKind,
            returnedCount: 0,
            gaps: [expect.stringMatching(/\S/)],
          }),
        ],
      });
    }
  }
  expect(searchEvidence).not.toHaveBeenCalled();
});

test('Visit grants do not admit external evidence even with meals or artifacts', () => {
  const grants = conversationSettingsPermissions.filter(
    permission => permission.purpose === 'visit_questions',
  );
  expect(grants.length).toBeGreaterThan(0);
  for (const grant of grants) {
    expect(grant.sourceKinds).not.toContain('external_medical');
    expect(grant.dataCategories).not.toContain('public_web_results');
    expect(grant.dataCategories).not.toContain('medical_literature');
  }
});

test.each([
  ['visit-question-personal-record-search', 'local-personal-records'],
  ['visit-question-reviewed-memory-search', 'local-reviewed-memory'],
] as const)('retains the saved source label for %s', (legacy, current) => {
  expect(conversationToolLabel(legacy)).toBe(conversationToolLabel(current));
});
