import type {
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { anthropicMessagesWire } from '../anthropicMessagesWire';
import { anthropicRequestBody } from '../anthropicRequestBody';
import { geminiGenerateContentWire } from '../geminiGenerateContentWire';
import {
  syntheticAnthropicKey,
  syntheticGeminiKey,
} from '../testSupport/syntheticApiHttp';

// Synthetic requests in the layout produced by the ordered Conversation writer:
// invariant system policy and authorized tools, then history, per-call guidance
// and the new turn. No real key, account or model is used.
const system: LanguageModelMessage[] = [
  { role: 'system', content: 'Synthetic shared policy.' },
  { role: 'system', content: 'Synthetic tool policy.' },
];
const tools: LanguageModelRequest['tools'] = [
  {
    name: 'read_records',
    description: 'Synthetic read-only tool.',
    inputSchema: { type: 'object', properties: { day: { type: 'string' } } },
  },
];
const capacity = (left: number): LanguageModelMessage => ({
  role: 'user',
  content: `Synthetic capacity ${left}`,
});
const turn = (text: string): LanguageModelMessage => ({
  role: 'user',
  content: text,
});
const lookup: LanguageModelMessage[] = [
  {
    role: 'assistant',
    content: '',
    toolCalls: [{ id: 'call_1', name: 'read_records', arguments: {} }],
  },
  { role: 'tool', toolCallId: 'call_1', result: { count: 1 } },
];

const first: LanguageModelRequest = {
  messages: [...system, capacity(2), turn('First synthetic question.')],
  tools,
  toolChoice: 'required',
  conversationPrefix: { hasHistory: false },
};
const continued: LanguageModelRequest = {
  messages: [...system, capacity(1), turn('First synthetic question.'), ...lookup],
  tools,
  conversationPrefix: { hasHistory: false },
};
const exhausted: LanguageModelRequest = {
  messages: [
    ...system,
    { role: 'user', content: 'Synthetic budget exhausted.' },
    capacity(0),
    turn('First synthetic question.'),
    ...lookup,
  ],
  tools,
  toolChoice: 'none',
  conversationPrefix: { hasHistory: false },
};
const second: LanguageModelRequest = {
  messages: [
    ...system,
    { role: 'user', content: 'Synthetic history block.' },
    capacity(2),
    turn('Second synthetic question.'),
  ],
  tools,
  conversationPrefix: { hasHistory: true },
};

function prefixBefore(body: string, key: string) {
  const index = body.indexOf(`"${key}":`);
  expect(index).toBeGreaterThan(0);
  return body.slice(0, index);
}

describe.each([
  [
    'Anthropic',
    (request: LanguageModelRequest) =>
      anthropicMessagesWire.generateRequest(syntheticAnthropicKey, 'claude-synthetic', request).body!,
    (request: LanguageModelRequest) =>
      anthropicMessagesWire.stream!.request(syntheticAnthropicKey, 'claude-synthetic', request).body!,
    'messages',
  ],
  [
    'Gemini',
    (request: LanguageModelRequest) =>
      geminiGenerateContentWire.generateRequest(syntheticGeminiKey, 'gemini-synthetic', request).body!,
    (request: LanguageModelRequest) =>
      geminiGenerateContentWire.stream!.request(syntheticGeminiKey, 'gemini-synthetic', request).body!,
    'contents',
  ],
] as const)('%s ordered Conversation wire', (_name, generate, stream, history) => {
  it.each([
    ['generate', generate],
    ['stream', stream],
  ] as const)('keeps instructions and tools as identical leading bytes (%s)', (_mode, serialize) => {
    const bodies = [first, continued, exhausted, second].map(serialize);
    const prefixes = bodies.map(body => prefixBefore(body, history));
    // First request -> lookup continuation -> budget stop -> next turn.
    expect(new Set(prefixes).size).toBe(1);
    expect(prefixes[0]).toContain('Synthetic shared policy.');
    expect(prefixes[0]).toContain('Synthetic tool policy.');
    expect(prefixes[0]).toContain('read_records');
    for (const body of bodies) {
      // Per-call guidance and the turn never precede the history position.
      expect(body.indexOf('Synthetic capacity')).toBeGreaterThan(body.indexOf(`"${history}":`));
      expect(body).not.toContain('cache_control');
      expect(body).not.toContain('cachedContent');
    }
    // Within one turn the continuation repeats the earlier bytes up to the turn.
    const sameTurn = (body: string) =>
      body.slice(0, body.indexOf('First synthetic question.'));
    expect(sameTurn(bodies[1]).replace('capacity 1', 'capacity 2')).toBe(sameTurn(bodies[0]));
  });
});

describe('budget-only stop', () => {
  it('keeps declarations and forbids calls where the wire supports it', () => {
    const claude = JSON.parse(
      anthropicMessagesWire.generateRequest(syntheticAnthropicKey, 'claude-synthetic', exhausted).body!,
    );
    expect(claude.tools).toHaveLength(1);
    expect(claude.tool_choice).toEqual({ type: 'none' });
    const gemini = JSON.parse(
      geminiGenerateContentWire.generateRequest(syntheticGeminiKey, 'gemini-synthetic', exhausted).body!,
    );
    expect(gemini.tools[0].functionDeclarations).toHaveLength(1);
    expect(gemini.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });
    const unchanged = JSON.parse(
      geminiGenerateContentWire.generateRequest(syntheticGeminiKey, 'gemini-synthetic', second).body!,
    );
    expect(unchanged.toolConfig).toBeUndefined();
  });

  it('rejects a call to a disabled tool instead of running it', () => {
    const claude = anthropicMessagesWire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'toolu_x', name: 'read_records', input: {} }],
      },
      exhausted,
    );
    expect(claude.ok).toBe(false);
    const gemini = geminiGenerateContentWire.parseGenerate(
      {
        candidates: [
          { finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'read_records', args: {} } }] } },
        ],
      },
      exhausted,
    );
    expect(gemini.ok).toBe(false);
  });
});

describe('Claude cache markers', () => {
  const markers = (body: unknown) =>
    JSON.stringify(body).split('"cache_control"').length - 1;

  it('sends no marker on the production wire', () => {
    for (const request of [first, continued, exhausted, second]) {
      expect(markers(anthropicRequestBody('claude-synthetic', request))).toBe(0);
      for (const body of [
        anthropicMessagesWire.generateRequest(syntheticAnthropicKey, 'claude-synthetic', request).body,
        anthropicMessagesWire.stream!.request(syntheticAnthropicKey, 'claude-synthetic', request).body,
      ])
        expect(body).not.toContain('cache_control');
    }
  });

  it('places stable and history-end markers only in a synthetic authorized serialization', () => {
    const withHistory = anthropicRequestBody('claude-synthetic', second, 'authorized');
    expect(markers(withHistory)).toBe(2);
    expect(withHistory.system).toEqual([
      {
        type: 'text',
        text: 'Synthetic shared policy.\n\nSynthetic tool policy.',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    const [opening] = withHistory.messages;
    expect(opening.content[0]).toEqual({
      type: 'text',
      text: 'Synthetic history block.',
      cache_control: { type: 'ephemeral' },
    });
    // The default five-minute lifetime: no explicit TTL, no current-turn marker.
    expect(JSON.stringify(withHistory)).not.toContain('ttl');
    expect(opening.content.slice(1).some((block: object) => 'cache_control' in block)).toBe(false);
    expect(markers(anthropicRequestBody('claude-synthetic', first, 'authorized'))).toBe(1);
  });

  it.each([
    ['no tools', { ...second, tools: undefined }],
    ['no ordered boundary', { ...second, conversationPrefix: undefined }],
  ])('sends no marker with %s', (_case, request) => {
    expect(markers(anthropicRequestBody('claude-synthetic', request, 'authorized'))).toBe(0);
  });
});

describe('cache usage diagnostics', () => {
  const answer = (usage: unknown) =>
    anthropicMessagesWire.parseGenerate(
      { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Synthetic.' }], usage },
      { messages: [] },
    );

  it('keeps reported zero, positive and missing counts distinct for Claude', () => {
    const read = answer({ input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 30, cache_creation_input_tokens: 0 });
    expect(read.ok && read.value.usage).toEqual({
      inputTokens: 40,
      outputTokens: 2,
      totalTokens: 42,
      cachedInputTokens: 30,
      cacheCreationInputTokens: 0,
    });
    const missing = answer({ input_tokens: 10, output_tokens: 2 });
    expect(missing.ok && missing.value.usage).toEqual({ inputTokens: 10, outputTokens: 2, totalTokens: 12 });
  });

  it.each([-1, 1.5, '7', null, Number.MAX_SAFE_INTEGER])(
    'ignores an invalid optional counter %p without failing the answer',
    value => {
      const result = answer({ input_tokens: 10, output_tokens: 2, cache_read_input_tokens: value, cache_creation_input_tokens: value });
      expect(result.ok && result.value.text).toBe('Synthetic.');
      expect(result.ok && result.value.usage).toEqual({ inputTokens: 10, outputTokens: 2, totalTokens: 12 });
    },
  );

  it('reads Gemini implicit cache counts as part of the prompt', () => {
    const parse = (cachedContentTokenCount: unknown) =>
      geminiGenerateContentWire.parseGenerate(
        {
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Synthetic.' }] } }],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5, totalTokenCount: 55, cachedContentTokenCount },
        },
        { messages: [] },
      );
    const zero = parse(0);
    expect(zero.ok && zero.value.usage?.cachedInputTokens).toBe(0);
    const some = parse(32);
    expect(some.ok && some.value.usage?.cachedInputTokens).toBe(32);
    for (const invalid of [undefined, 51, -3]) {
      const result = parse(invalid);
      expect(result.ok && result.value.usage).toEqual({ inputTokens: 50, outputTokens: 5, totalTokens: 55 });
    }
  });
});
