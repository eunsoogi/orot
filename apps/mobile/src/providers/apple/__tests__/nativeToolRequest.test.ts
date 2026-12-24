import { serializeAppleRequest } from '../serializeRequest';

// The SDK registers tools separately from the task output schema; JSON choices are not tools.
test('serializes SDK tool parameters independently of the current answer schema', () => {
  const request = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Read synthetic evidence.' }],
    tools: [
      {
        name: 'read_records',
        description: 'Read records',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
          additionalProperties: false,
        },
      },
    ],
    toolChoice: 'required',
    responseFormat: { name: 'Answer', schema: { type: 'string' } },
  });
  expect(request.nativeTools).toMatchObject([
    {
      name: 'read_records',
      parameters: {
        kind: 'object',
        properties: [{ name: 'query', schema: { kind: 'string' } }],
      },
    },
  ]);
  expect(request.nativeResponseSchema).toEqual({ kind: 'string' });
  expect(request.nativeToolChoice).toBe('required');
});

test('carries call identity and validated results separately for callback matching', () => {
  const call = {
    id: 'bridge-owned-1',
    name: 'read_records',
    arguments: { query: 'test' },
  };
  const messages = [
    { role: 'user', content: 'Read synthetic evidence.' },
    { role: 'assistant', content: '', toolCalls: [call] },
    {
      role: 'tool',
      toolCallId: call.id,
      result: { sourceIds: ['source-1'] },
    },
  ] as const;
  const request = serializeAppleRequest({ messages });
  expect(request).not.toHaveProperty('freshLookupSession');
  expect(serializeAppleRequest({ messages }, undefined, 'fresh')).toEqual({
    ...request,
    freshLookupSession: true,
  });
  expect(request.nativeToolCalls).toEqual([call]);
  expect(request.nativeToolResults).toEqual([
    { toolCallId: call.id, result: { sourceIds: ['source-1'] } },
  ]);
});

test('a repeated request holds the results in its prompt and resumes no native call', () => {
  const call = { id: 'bridge-owned-1', name: 'read_records', arguments: {} };
  const messages = [
    { role: 'user', content: 'Read synthetic evidence.' },
    { role: 'assistant', content: '', toolCalls: [call] },
    { role: 'tool', toolCallId: call.id, result: { id: 'synthetic-result' } },
  ] as const;
  const first = serializeAppleRequest({ messages });
  const repeated = serializeAppleRequest({ messages }, undefined, 'repeat');
  // Native took the waiting call with the first request and would refuse it now.
  expect(repeated).toEqual({
    ...first,
    nativeToolCalls: [],
    nativeToolResults: [],
  });
  expect(repeated.prompt).toContain('synthetic-result');
});
