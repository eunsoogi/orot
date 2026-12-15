import type { LanguageModelRequest } from '@orot/model-runtime';
import { createNativeMedGemmaToolWire } from '../nativeMedGemmaToolWire';

const user = { role: 'user', content: 'Synthetic records question.' } as const;
const tool = {
  name: 'local-health-context',
  description: 'Read selected synthetic records.',
  inputSchema: { type: 'object' },
};
const request: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Base policy.' },
    user,
    { role: 'system', content: 'Use only supplied tools.' },
  ],
  tools: [tool],
  toolChoice: 'required',
  maxOutputTokens: 1024,
};

test('keeps system policy in the LiteRT preface and declarations on the current request', () => {
  const wire = createNativeMedGemmaToolWire();
  const outgoing = wire.prepare(request);
  expect(outgoing && JSON.parse(outgoing.json)).toEqual({
    messages: [
      {
        role: 'system',
        content: [
          { type: 'text', text: 'Base policy.' },
          { type: 'text', text: '\n\n' },
          { type: 'text', text: 'Use only supplied tools.' },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'text', text: user.content }],
      },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      },
    ],
    maxOutputTokens: 1024,
    requireTool: true,
  });
});

test('accepts only a complete fresh batch of matched IDs and replays the original call frames', () => {
  const wire = createNativeMedGemmaToolWire();
  const outgoing = wire.prepare(request)!;
  const result = wire.receive(
    {
      status: 'tool_calls',
      text: '',
      toolCalls: [
        { name: tool.name, arguments: { query: 'first' } },
        { name: tool.name, arguments: { query: 'second' } },
      ],
    },
    'mock-1',
    outgoing,
  );
  if (!result || typeof result === 'string') throw new Error('Missing calls.');
  const [first, second] = result.toolCalls;
  expect(first!.id).not.toEqual(second!.id);
  const reply: LanguageModelRequest = {
    messages: [
      user,
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ ...first!, arguments: { normalized: true } }, second!],
      },
      { role: 'tool', toolCallId: first!.id, result: { sample: 1 } },
      { role: 'tool', toolCallId: second!.id, result: { sample: 2 } },
    ],
  };
  expect(
    wire.prepare({ messages: reply.messages.slice(0, -1) }),
  ).toBeUndefined();
  expect(
    wire.prepare({
      messages: [
        ...reply.messages.slice(0, -1),
        { role: 'tool', toolCallId: 'unknown', result: {} },
      ],
    }),
  ).toBeUndefined();
  const followUp = wire.prepare(reply)!;
  expect(JSON.parse(followUp.json).messages.slice(-2)).toEqual([
    {
      role: 'assistant',
      tool_calls: result.toolCalls.map(call => ({
        type: 'function',
        id: call.id,
        function: { name: call.name, arguments: call.arguments },
      })),
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool_response',
          name: tool.name,
          id: first!.id,
          response: { sample: 1 },
        },
        {
          type: 'tool_response',
          name: tool.name,
          id: second!.id,
          response: { sample: 2 },
        },
      ],
    },
  ]);
  expect(followUp.claim()).toBe(true);
  expect(followUp.claim()).toBe(false);
  expect(wire.prepare(reply)).toBeUndefined();
});

test('refuses unknown tool names and withholds complete text on a required lookup', () => {
  const wire = createNativeMedGemmaToolWire();
  const outgoing = wire.prepare(request)!;
  expect(
    wire.receive(
      { status: 'complete', text: 'Not publishable' },
      'mock-1',
      outgoing,
    ),
  ).toBe('required_tool_missing');
  expect(
    wire.receive(
      {
        status: 'tool_calls',
        text: '',
        toolCalls: [{ name: 'unoffered', arguments: {} }],
      },
      'mock-2',
      outgoing,
    ),
  ).toBeUndefined();
});
