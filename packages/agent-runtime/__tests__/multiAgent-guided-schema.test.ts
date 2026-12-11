import { citationReferences } from '../src/multiAgent/protocol';
import {
  conversationNativeToolDefinition,
  conversationToolDefinitionsForProvider,
  guidedSchema,
} from '../src/multiAgent/guidedSchema';
import type { EvidenceBatch, EvidenceItem } from '../src';
import { buildTaskRequest } from '../src/multiAgent/requests';
import { DEFAULT_MULTI_AGENT_BUDGET } from '../src';

const item: EvidenceItem = {
  sourceKind: 'personal_record',
  sourceId: 'source-1',
  sourceRevision: 'revision-1',
  evidenceId: 'evidence-1',
  evidenceRevision: 'revision-1',
  locator: { kind: 'structured_record', recordId: 'record-1' },
  effectiveTime: null,
  reviewState: 'reviewed',
  content: 'Synthetic evidence',
};
const batch: EvidenceBatch = { items: [item], coverage: [], conflicts: [] };

test('binds generated citation IDs to exact current references, rejecting unknown or ambiguous IDs', () => {
  expect(citationReferences(['evidence-1'], batch)).toEqual([
    expect.objectContaining({ sourceId: 'source-1', evidenceRevision: 'revision-1' }),
  ]);
  expect(citationReferences(['missing'], batch)).toBeUndefined();
  expect(citationReferences(['evidence-1', 'evidence-1'], batch)).toBeUndefined();
  expect(
    citationReferences(['evidence-1'], {
      ...batch,
      items: [item, { ...item, sourceId: 'other-source' }],
    }),
  ).toBeUndefined();
});

test('projects native generation guidance without mutating the authoritative schema', () => {
  const original = {
    oneOf: [
      {
        type: 'object',
        properties: {
          status: { const: 'ready' },
          text: { type: 'string', minLength: 2, maxLength: 5 },
        },
      },
    ],
  };
  const before = JSON.stringify(original);
  expect(guidedSchema(original)).toEqual({
    anyOf: [
      { type: 'object', properties: { status: { enum: ['ready'] }, text: { type: 'string' } } },
    ],
  });
  expect(JSON.stringify(original)).toBe(before);
  expect(guidedSchema({ type: 'string', unsupportedKeyword: true })).toEqual({
    type: 'string',
    unsupportedKeyword: true,
  });
});

test('guided citation appendix sends only allowlisted IDs and leaves reference validation local', async () => {
  const request = await buildTaskRequest(
    {
      kind: 'language-model',
      id: 'guided',
      displayName: 'Guided',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: true,
        toolCalling: false,
      },
      generate: async () => {
        throw new Error('Not used');
      },
    },
    {
      taskType: 'test',
      taskVersion: '1',
      systemPrompt: 'Use current evidence.',
      resultSchema: { type: 'string' },
      createMessages: () => [{ role: 'user', content: 'Synthetic task' }],
      validateResult: (value) => ({ status: 'valid', value }),
    },
    { request: 'Synthetic task', evidence: batch },
    DEFAULT_MULTI_AGENT_BUDGET,
  );
  if (request.status !== 'ready') throw new Error('Expected request');
  const appendix = request.request.messages.at(-1);
  if (appendix?.role !== 'user' || typeof appendix.content !== 'string')
    throw new Error('Expected appendix');
  expect(JSON.parse(appendix.content.split('\n')[1]!)).toEqual(['evidence-1']);
  expect(appendix.content).not.toContain('sourceRevision');
  expect(JSON.stringify(request.request.responseFormat?.schema)).toContain('exact unique union');
  // Available IDs remain in the prompt; native array generation must not enumerate all choices.
  expect(JSON.stringify(request.request.responseFormat?.schema)).not.toContain(
    '"enum":["evidence-1"]',
  );
  expect(citationReferences(['evidence-1'], batch)?.[0]?.sourceRevision).toBe('revision-1');
});

test('preserves an integer minimum only when a native transport and its exact tool both opt in', () => {
  const schema = {
    type: 'object',
    properties: {
      days: { type: 'integer', minimum: 1, maximum: 365 },
      fraction: { type: 'integer', minimum: 0.5 },
      amount: { type: 'number', minimum: 1 },
    },
  };
  const tool = { id: 'synthetic', description: 'Synthetic tool', inputSchema: schema };
  const opted = { ...tool, nativeToolIntegerMinimum: true as const };
  const base = {
    inputTypes: ['text'] as const,
    streaming: true,
    structuredOutput: true,
    toolCalling: true,
  };
  const compatible = { ...base, nativeToolIntegerMinimum: true as const };
  const fallback = conversationNativeToolDefinition(opted);
  expect(conversationToolDefinitionsForProvider([opted], base)).toEqual([fallback]);
  expect(conversationToolDefinitionsForProvider([tool], compatible)).toEqual([fallback]);
  expect(conversationToolDefinitionsForProvider([opted], compatible)[0]?.inputSchema).toEqual({
    type: 'object',
    properties: {
      days: { type: 'integer', minimum: 1 },
      fraction: { type: 'integer' },
      amount: { type: 'number' },
    },
  });
  expect(schema.properties.days).toEqual({ type: 'integer', minimum: 1, maximum: 365 });
});
