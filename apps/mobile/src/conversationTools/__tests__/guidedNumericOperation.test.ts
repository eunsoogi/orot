import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { scopedConversationVersion } from '../../ragConversation/scopedConversationVersion';
import { openAiResponsesTextWire } from '../../providers/openAiResponses/openAiResponsesTextWire';
import { compileNativeToolSchema } from '../../providers/apple/schema';
import { guidedConversationPeriod } from '../guidedHealthPeriod';
import {
  canonicalHealthNumericInput,
  parseHealthContextToolInput,
} from '../healthContextToolInput';
import { healthContextToolDefinition } from '../healthContextToolDefinition';
import { healthNumericOperationSchema } from '../../healthEvidence/healthContext/numericOperation';
import { healthNumericObjectToolSchema } from '../../healthEvidence/healthContext/numericRequest';

const original: EvidenceSearchTool = {
  ...healthContextToolDefinition('rag'),
  parseInput: value => parseHealthContextToolInput(value, true),
  search: jest.fn(),
};
const legacy = guidedConversationPeriod(original);
const typed = guidedConversationPeriod(original, false, true);
const period = { mode: 'duration', recent: { count: 2, unit: 'weeks' } };
const read = { period, topics: ['measurements'], detail: 'daily' };
const comparison = {
  before: { fromDate: '2026-10-01', toDateExclusive: '2026-10-08' },
  after: { fromDate: '2026-10-08', toDateExclusive: '2026-10-15' },
};
const threshold = {
  concept: 'body_mass',
  unit: 'kg',
  operator: 'gt',
  value: 80,
};

test.each([
  ['comparison', { comparison }],
  ['threshold', { threshold }],
  ['both', { comparison, threshold }],
] as const)(
  'admits %s and passes exactly the earlier domain request',
  (operation, numeric) => {
    const value = typed.parseInput({
      ...read,
      numeric: { operation, ...numeric },
    });
    expect(value).toEqual({
      days: 14,
      topics: ['measurements'],
      detail: 'daily',
      numeric,
    });
    expect(legacy.parseInput({ ...read, numeric })).toEqual(value);
    expect(
      legacy.parseInput({ ...read, numeric: { operation, ...numeric } }),
    ).toBeUndefined();
    expect(typed.search).toBe(original.search);
    expect(typed.inputSchema).toBe(original.inputSchema);
    expect(typed.normalizedInputSchema).toHaveProperty(
      'properties.numeric',
      healthNumericObjectToolSchema(),
    );
    expect(legacy.normalizedInputSchema).toBeUndefined();
  },
);

test('ordinary reads omit computation, and old valid compact inputs stay valid', () => {
  expect(typed.parseInput(read)).toEqual(legacy.parseInput(read));
  expect(typed.parseInput(read)).not.toHaveProperty('numeric');
  const compact = { ...read, numeric: 'count:body_mass,kg,gt,80' };
  const archived = legacy.parseInput(compact);
  expect(archived).toHaveProperty('numeric', compact.numeric);
  expect(typed.parseInput(compact)).toEqual(
    canonicalHealthNumericInput(archived),
  );
  expect(typed.parseInput(compact)).toHaveProperty(
    'numeric.threshold',
    threshold,
  );
});

test.each([
  {},
  '',
  null,
  { operation: 'threshold' },
  { operation: 'unknown', threshold },
  { operation: 'comparison', threshold },
  { operation: 'both', threshold },
  { operation: 'threshold', threshold, comparison },
  { operation: 'threshold', threshold: { ...threshold, value: '80' } },
  { operation: 'threshold', threshold: { ...threshold, value: NaN } },
  { operation: 'threshold', threshold: { ...threshold, operator: 'between' } },
  { operation: 'threshold', threshold: { ...threshold, unknown: true } },
  {
    operation: 'comparison',
    comparison: { ...comparison, after: comparison.before },
  },
  {
    operation: 'comparison',
    comparison: {
      ...comparison,
      before: { ...comparison.before, fromDate: '2026-02-30' },
    },
  },
])('cannot discard or guess malformed numeric input %#', numeric => {
  expect(typed.parseInput({ ...read, numeric })).toBeUndefined();
  expect(
    typed.nativeArgumentCorrection!({ ...read, numeric, detail: 'other' }),
  ).toBeUndefined();
});

test('a presentation correction retains the exact tagged operation, period and topic', () => {
  const numeric = { operation: 'both', comparison, threshold };
  const check = typed.nativeArgumentCorrection!({
    ...read,
    numeric,
    detail: 'other',
  })!;
  const accepted = typed.parseInput({ ...read, numeric })!;
  expect(check(accepted)).toBe(true);
  expect(check(typed.parseInput(read)!)).toBe(false);
  expect(check({ ...accepted, days: 15 })).toBe(false);
  expect(check({ ...accepted, topics: ['sleep'] })).toBe(false);
  expect(
    check(
      typed.parseInput({
        ...read,
        numeric: { ...numeric, threshold: { ...threshold, value: 81 } },
      })!,
    ),
  ).toBe(false);
});

test('the shared numeric wire declares each canonical typed payload exactly once', () => {
  const canonical = healthNumericObjectToolSchema();
  expect(healthNumericOperationSchema()).toEqual({
    type: 'object',
    description: expect.any(String),
    additionalProperties: false,
    required: ['operation'],
    properties: {
      operation: {
        type: 'string',
        enum: ['comparison', 'threshold', 'both'],
      },
      ...canonical.properties,
    },
  });
});

test('Apple native guide retains the required operation and both typed payloads once', () => {
  const parameters = compileNativeToolSchema(
    {
      name: typed.id,
      description: typed.description,
      inputSchema: typed.nativeToolInputSchema!,
    },
    0,
  );
  if (parameters.kind !== 'object') throw Error('Expected native object');
  const numeric = parameters.properties.find(x => x.name === 'numeric');
  expect(numeric?.optional).toBe(true);
  if (numeric?.schema.kind !== 'object') throw Error('Expected numeric object');
  const fields = numeric.schema.properties;
  expect(fields.map(field => [field.name, field.optional])).toEqual([
    ['operation', false],
    ['comparison', true],
    ['threshold', true],
  ]);
  expect(fields[0]?.schema).toMatchObject({
    kind: 'enum',
    values: ['comparison', 'threshold', 'both'],
  });
  const compare = fields[1]?.schema;
  const thresholdSchema = fields[2]?.schema;
  if (compare?.kind !== 'object' || thresholdSchema?.kind !== 'object')
    throw Error('Expected typed computation fields');
  expect(compare.properties.map(field => [field.name, field.optional])).toEqual(
    [
      ['before', false],
      ['after', false],
    ],
  );
  for (const range of compare.properties) {
    if (range.schema.kind !== 'object') throw Error('Expected date range');
    expect(
      range.schema.properties.map(field => [field.name, field.optional]),
    ).toEqual([
      ['fromDate', false],
      ['toDateExclusive', false],
    ]);
  }
  expect(thresholdSchema.properties.every(field => !field.optional)).toBe(true);
  expect(
    thresholdSchema.properties.find(x => x.name === 'value')?.schema.kind,
  ).toBe('number');
  expect(typed.nativeToolInputSchema).toHaveProperty(
    'properties.numeric',
    healthNumericOperationSchema(),
  );
  expect(legacy.nativeToolInputSchema).toHaveProperty(
    'properties.numeric.type',
    'string',
  );
});

test('the public Responses wire retains the exact optional typed operation', () => {
  const request = openAiResponsesTextWire.request(
    'synthetic-key',
    'synthetic-model',
    {
      messages: [{ role: 'user', content: 'Synthetic computation' }],
      tools: [
        {
          name: typed.id,
          description: typed.description,
          inputSchema: typed.nativeToolInputSchema!,
        },
      ],
    },
  );
  expect(JSON.parse(request.body ?? '{}').tools[0].parameters).toHaveProperty(
    'properties.numeric',
    healthNumericOperationSchema(),
  );
});

test('the new identity cannot alter archived non-guided tasks or grant missing record scope', () => {
  for (const version of [
    '79:75:100000:typed-operation',
    '79:86:100000:typed-operation',
    '79:86p1:000000:typed-operation',
    '79:86p1:100000:no-page:typed-operation',
    '79:86p1:100000:typed-operation\n',
    '79:86p1:100000:typed-numeric',
  ])
    expect(scopedConversationVersion(version)).toBeUndefined();
  expect(
    scopedConversationVersion('79:86p1:100100:no-page:typed-operation'),
  ).toEqual({
    base: '86p1',
    profile: '100100',
    omitGeneratedPagination: true,
    typedNumeric: true,
  });
});
