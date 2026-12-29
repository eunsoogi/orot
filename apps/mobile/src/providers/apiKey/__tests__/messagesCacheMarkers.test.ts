import type { LanguageModelRequest } from '@orot/model-runtime';
import { anthropicMessagesWire } from '../anthropicMessagesWire';
import { anthropicRequestBody } from '../anthropicRequestBody';
import { geminiGenerateContentWire } from '../geminiGenerateContentWire';
import {
  syntheticAnthropicKey,
  syntheticGeminiKey,
} from '../testSupport/syntheticApiHttp';
import {
  continued,
  exhausted,
  first,
  second,
} from '../testSupport/orderedConversationRequests';

// Claude prompt caching is on by default for every eligible request that the
// existing permission check already allowed. There is no cache-specific step.
const markers = (body: unknown) =>
  (typeof body === 'string' ? body : JSON.stringify(body)).split(
    '"cache_control"',
  ).length - 1;
const wires = (request: LanguageModelRequest) => [
  anthropicMessagesWire.generateRequest(
    syntheticAnthropicKey,
    'claude-synthetic',
    { ...request, maxOutputTokens: 23456 },
  ).body,
  anthropicMessagesWire.stream!.request(
    syntheticAnthropicKey,
    'claude-synthetic',
    { ...request, maxOutputTokens: 23456 },
  ).body,
];

describe('Claude cache markers', () => {
  it('marks the stable part and the end of history by default', () => {
    const body = anthropicRequestBody('claude-synthetic', {
      ...second,
      maxOutputTokens: 23456,
    });
    expect(markers(body)).toBe(2);
    expect(body.system).toEqual([
      {
        type: 'text',
        text: 'Synthetic shared policy.\n\nSynthetic tool policy.',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    const [opening] = body.messages;
    expect(opening.content[0]).toEqual({
      type: 'text',
      text: 'Synthetic history block.',
      cache_control: { type: 'ephemeral' },
    });
    // Default five-minute lifetime: no explicit TTL, no current-turn marker.
    expect(JSON.stringify(body)).not.toContain('ttl');
    expect(
      opening.content
        .slice(1)
        .some((block: object) => 'cache_control' in block),
    ).toBe(false);
    for (const wire of wires(second)) expect(markers(wire)).toBe(2);
  });

  it('keeps within the vendor limit of four markers on every eligible request', () => {
    // Without history only the stable part is marked.
    for (const request of [first, continued, exhausted]) {
      for (const wire of wires(request)) expect(markers(wire)).toBe(1);
    }
    for (const request of [first, continued, exhausted, second])
      expect(
        markers(
          anthropicRequestBody('m', { ...request, maxOutputTokens: 23456 }),
        ),
      ).toBeLessThanOrEqual(4);
  });

  it('keeps the marked stable bytes identical from the first request to the next turn', () => {
    const stable = (request: LanguageModelRequest) => {
      const body = wires(request)[0]!;
      return body.slice(0, body.indexOf('"messages":'));
    };
    expect(
      new Set([first, continued, exhausted, second].map(stable)).size,
    ).toBe(1);
  });

  it.each([
    ['no tools', { ...second, tools: undefined }],
    [
      'no ordered Conversation boundary',
      { ...second, conversationPrefix: undefined },
    ],
    [
      'no system instructions',
      { ...second, messages: second.messages.filter(m => m.role !== 'system') },
    ],
  ])('sends no marker with %s', (_case, request) => {
    expect(
      markers(
        anthropicRequestBody('claude-synthetic', {
          ...request,
          maxOutputTokens: 23456,
        }),
      ),
    ).toBe(0);
    for (const wire of wires(request)) expect(markers(wire)).toBe(0);
  });

  it('marks only the last two of several history blocks', () => {
    const [shared, history, ...rest] = second.messages;
    const request: LanguageModelRequest = {
      ...second,
      messages: [
        shared!,
        { role: 'user', content: 'Synthetic history header.' },
        { role: 'user', content: 'Synthetic first exchange.' },
        history!,
        ...rest,
      ],
      conversationPrefix: { hasHistory: true, historyBlocks: 3 },
    };
    const body = anthropicRequestBody('claude-synthetic', {
      ...request,
      maxOutputTokens: 23456,
    });
    const blocks = body.messages[0].content as Record<string, unknown>[];
    expect(blocks.map(block => 'cache_control' in block)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(markers(body)).toBe(3);
    for (const wire of wires(request)) expect(markers(wire)).toBe(3);
  });

  it('sends no marker on meal photo classification or a tool-free structured request', () => {
    // Photo Decisions and menu Responses send their own body with a native
    // JSON format; they are not ordered Conversation requests.
    const responseFormat = {
      name: 'meal_photo_decisions',
      schema: { type: 'object', properties: {} },
    };
    const photos = ['c3ludGhldGlj'];
    const claude = anthropicMessagesWire.photoRequest!(
      syntheticAnthropicKey,
      'claude-synthetic',
      'Synthetic classification.',
      photos,
      responseFormat,
      23_456,
    );
    const gemini = geminiGenerateContentWire.photoRequest!(
      syntheticGeminiKey,
      'gemini-synthetic',
      'Synthetic classification.',
      photos,
      responseFormat,
    );
    expect(claude.body).toContain('output_config');
    expect(gemini.body).toContain('responseJsonSchema');
    for (const body of [claude.body, gemini.body])
      expect(markers(body)).toBe(0);
    const structured: LanguageModelRequest = {
      messages: second.messages,
      responseFormat,
    };
    expect(
      markers(
        anthropicRequestBody('claude-synthetic', {
          ...structured,
          maxOutputTokens: 23456,
        }),
      ),
    ).toBe(0);
    for (const wire of wires(structured)) expect(markers(wire)).toBe(0);
  });
});
