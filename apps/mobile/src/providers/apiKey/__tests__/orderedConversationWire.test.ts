import type { LanguageModelRequest } from '@orot/model-runtime';
import { anthropicMessagesWire } from '../anthropicMessagesWire';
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

function prefixBefore(body: string, key: string) {
  const index = body.indexOf(`"${key}":`);
  expect(index).toBeGreaterThan(0);
  return body.slice(0, index);
}

describe.each([
  [
    'Anthropic',
    (request: LanguageModelRequest) =>
      anthropicMessagesWire.generateRequest(
        syntheticAnthropicKey,
        'claude-synthetic',
        { ...request, maxOutputTokens: 23456 },
      ).body!,
    (request: LanguageModelRequest) =>
      anthropicMessagesWire.stream!.request(
        syntheticAnthropicKey,
        'claude-synthetic',
        { ...request, maxOutputTokens: 23456 },
      ).body!,
    'messages',
  ],
  [
    'Gemini',
    (request: LanguageModelRequest) =>
      geminiGenerateContentWire.generateRequest(
        syntheticGeminiKey,
        'gemini-synthetic',
        request,
      ).body!,
    (request: LanguageModelRequest) =>
      geminiGenerateContentWire.stream!.request(
        syntheticGeminiKey,
        'gemini-synthetic',
        request,
      ).body!,
    'contents',
  ],
] as const)(
  '%s ordered Conversation wire',
  (_name, generate, stream, history) => {
    it.each([
      ['generate', generate],
      ['stream', stream],
    ] as const)(
      'keeps instructions and tools as identical leading bytes (%s)',
      (_mode, serialize) => {
        const bodies = [first, continued, exhausted, second].map(serialize);
        const prefixes = bodies.map(body => prefixBefore(body, history));
        // First request -> lookup continuation -> budget stop -> next turn.
        expect(new Set(prefixes).size).toBe(1);
        expect(prefixes[0]).toContain('Synthetic shared policy.');
        expect(prefixes[0]).toContain('Synthetic tool policy.');
        expect(prefixes[0]).toContain('read_records');
        for (const body of bodies) {
          // Per-call guidance and the turn never precede the history position.
          expect(body.indexOf('Synthetic capacity')).toBeGreaterThan(
            body.indexOf(`"${history}":`),
          );
          // Gemini relies on implicit caching: no stored cache object.
          expect(body).not.toContain('cachedContent');
        }
        // Within one turn the continuation repeats the earlier bytes up to the turn.
        const sameTurn = (body: string) =>
          body.slice(0, body.indexOf('First synthetic question.'));
        expect(sameTurn(bodies[1]).replace('capacity 1', 'capacity 2')).toBe(
          sameTurn(bodies[0]),
        );
      },
    );
  },
);

describe('budget-only stop', () => {
  it('keeps declarations and forbids calls where the wire supports it', () => {
    const claude = JSON.parse(
      anthropicMessagesWire.generateRequest(
        syntheticAnthropicKey,
        'claude-synthetic',
        { ...exhausted, maxOutputTokens: 23456 },
      ).body!,
    );
    expect(claude.tools).toHaveLength(1);
    expect(claude.tool_choice).toEqual({ type: 'none' });
    const gemini = JSON.parse(
      geminiGenerateContentWire.generateRequest(
        syntheticGeminiKey,
        'gemini-synthetic',
        exhausted,
      ).body!,
    );
    expect(gemini.tools[0].functionDeclarations).toHaveLength(1);
    expect(gemini.toolConfig).toEqual({
      functionCallingConfig: { mode: 'NONE' },
    });
    const unchanged = JSON.parse(
      geminiGenerateContentWire.generateRequest(
        syntheticGeminiKey,
        'gemini-synthetic',
        second,
      ).body!,
    );
    expect(unchanged.toolConfig).toBeUndefined();
  });

  it('rejects a call to a disabled tool instead of running it', () => {
    const claude = anthropicMessagesWire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'toolu_x', name: 'read_records', input: {} },
        ],
      },
      exhausted,
    );
    expect(claude.ok).toBe(false);
    const gemini = geminiGenerateContentWire.parseGenerate(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [{ functionCall: { name: 'read_records', args: {} } }],
            },
          },
        ],
      },
      exhausted,
    );
    expect(gemini.ok).toBe(false);
  });
});
