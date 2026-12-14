import { describeConversationA2UIFrames } from '../conversationA2UIFrameDescription';

test('only rewrites the frame description without mutating the schema', () => {
  const frame = Object.freeze({
    type: 'array',
    description: 'original',
    maxItems: 4,
  });
  const other = Object.freeze({ type: 'string', description: 'unrelated' });
  const properties = Object.freeze({ a2uiFrames: frame, answer: other });
  const schema = Object.freeze({
    type: 'object',
    properties,
    required: ['answer'],
  });
  const result = describeConversationA2UIFrames(
    schema,
    text => text + ' extension',
  );
  expect(result).toEqual({
    ...schema,
    properties: {
      ...properties,
      a2uiFrames: { ...frame, description: 'original extension' },
    },
  });
  expect(result.properties).not.toBe(properties);
  expect((result.properties as typeof properties).answer).toBe(other);
  expect(result.required).toBe(schema.required);
  expect(schema.properties.a2uiFrames.description).toBe('original');
});

const unsupportedGuidanceSchemas: Parameters<
  typeof describeConversationA2UIFrames
>[0][] = [
  {},
  { properties: [] },
  { properties: { a2uiFrames: null } },
  { properties: { a2uiFrames: { description: 4 } } },
];

test.each(unsupportedGuidanceSchemas)(
  'returns the exact original for absent or unsupported guidance',
  schema => {
    const rewrite = jest.fn(() => 'never');
    expect(describeConversationA2UIFrames(schema, rewrite)).toBe(schema);
    expect(rewrite).not.toHaveBeenCalled();
  },
);
