import type { LanguageModelRequest } from '@orot/model-runtime';
import { geminiGenerateContentWire as wire } from '../geminiGenerateContentWire';
import { jsonBody } from '../testSupport/syntheticApiHttp';

const key = 'synthetic-gemini-key';

describe('Gemini failure classification', () => {
  // https://ai.google.dev/gemini-api/docs/api-errors (`failed_precondition`, HTTP 400):
  // "The request cannot be processed because a prerequisite is not met (for example,
  // disabled billing)." Recommended action: "Verify project billing status".
  it.each([
    { code: 400, status: 'FAILED_PRECONDITION', message: 'synthetic' },
    { code: 'failed_precondition', message: 'synthetic' },
  ])('treats a billing precondition as a quota or billing state', error => {
    expect(wire.classifyFailure(400, { error })).toBe('quota');
  });
});

describe('Gemini thought signatures', () => {
  // https://ai.google.dev/gemini-api/docs/thinking#signatures: signatures "are required
  // to maintain reasoning continuity across multi-turn interactions" and "can be
  // attached to any part, such as living inside `functionCall` parts".
  const tools: LanguageModelRequest['tools'] = [
    {
      name: 'read_records',
      description: 'Synthetic tool.',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  it('returns each signature on the same functionCall part in the next request', () => {
    const parsed = wire.parseGenerate(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: { name: 'read_records', args: { n: 1 } },
                  thoughtSignature: 'c3ludGhldGljLXNpZ25hdHVyZQ==',
                },
                { functionCall: { name: 'read_records', args: { n: 2 } } },
              ],
            },
          },
        ],
      },
      { messages: [{ role: 'user', content: 'Q' }], tools },
    );
    expect(parsed.ok).toBe(true);
    const calls = parsed.ok ? parsed.value.toolCalls : [];
    expect(calls).toHaveLength(2);
    expect(calls[0]!.id).not.toBe(calls[1]!.id);
    const next = jsonBody(
      wire.generateRequest(key, 'gemini-synthetic', {
        messages: [
          { role: 'user', content: 'Q' },
          { role: 'assistant', content: '', toolCalls: calls },
          { role: 'tool', toolCallId: calls[0]!.id, result: { count: 1 } },
          { role: 'tool', toolCallId: calls[1]!.id, result: { count: 2 } },
        ],
        tools,
      }),
    ) as { contents: { role: string; parts: Record<string, unknown>[] }[] };
    expect(next.contents[1]).toEqual({
      role: 'model',
      parts: [
        {
          functionCall: { name: 'read_records', args: { n: 1 } },
          thoughtSignature: 'c3ludGhldGljLXNpZ25hdHVyZQ==',
        },
        { functionCall: { name: 'read_records', args: { n: 2 } } },
      ],
    });
  });

  it('does not reuse a signature for a later call with a new local id', () => {
    const response = (thoughtSignature?: string) => ({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              {
                functionCall: { name: 'read_records', args: {} },
                ...(thoughtSignature ? { thoughtSignature } : {}),
              },
            ],
          },
        },
      ],
    });
    const request = { messages: [{ role: 'user' as const, content: 'Q' }] };
    const first = wire.parseGenerate(response('c2lnLWE='), request);
    const second = wire.parseGenerate(response(), request);
    const secondCall = second.ok ? second.value.toolCalls[0]! : undefined;
    expect(first.ok && first.value.toolCalls[0]!.id).not.toBe(secondCall?.id);
    const body = jsonBody(
      wire.generateRequest(key, 'gemini-synthetic', {
        messages: [
          { role: 'user', content: 'Q' },
          { role: 'assistant', content: '', toolCalls: [secondCall!] },
        ],
      }),
    ) as { contents: { parts: Record<string, unknown>[] }[] };
    expect(body.contents[1]!.parts[0]!.thoughtSignature).toBeUndefined();
  });
});
