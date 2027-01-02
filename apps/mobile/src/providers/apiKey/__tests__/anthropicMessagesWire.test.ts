import type { LanguageModelRequest } from '@orot/model-runtime';
import { anthropicMessagesWire as wire } from '../anthropicMessagesWire';
import {
  jsonBody,
  syntheticAnthropicKey as key,
} from '../testSupport/syntheticApiHttp';

// Request shapes are compared with the official Messages API reference:
// https://platform.claude.com/docs/en/api/messages
const toolTurn: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Synthetic system instruction.' },
    { role: 'user', content: 'Synthetic question.' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        {
          id: 'toolu_1',
          name: 'read_records',
          arguments: { kind: 'synthetic' },
        },
        { id: 'toolu_2', name: 'read_records', arguments: { kind: 'other' } },
      ],
    },
    { role: 'tool', toolCallId: 'toolu_1', result: { count: 1 } },
    { role: 'tool', toolCallId: 'toolu_2', result: 'plain text' },
  ],
  tools: [
    {
      name: 'read_records',
      description: 'Synthetic tool.',
      inputSchema: { type: 'object', properties: { kind: { type: 'string' } } },
    },
  ],
  toolChoice: 'required',
  maxOutputTokens: 512,
  temperature: 0.2,
};

describe('Anthropic Messages wire format', () => {
  it('builds a documented Messages request with key only in the header', () => {
    const request = wire.generateRequest(key, 'claude-synthetic', toolTurn);
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request.method).toBe('POST');
    // Overview: `Authorization` takes "an access token or a Developer API key";
    // `x-api-key` is a "Legacy fallback". Versioning: newest listed is 2026-10-21.
    expect(request.headers).toEqual({
      authorization: `Bearer ${key}`,
      'anthropic-version': '2026-10-21',
      'content-type': 'application/json',
    });
    expect(request.url).not.toContain(key);
    expect(request.body).not.toContain(key);
    expect(jsonBody(request)).toEqual({
      model: 'claude-synthetic',
      max_tokens: 512,
      system: 'Synthetic system instruction.',
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: 'Synthetic question.' }],
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'read_records',
              input: { kind: 'synthetic' },
            },
            {
              type: 'tool_use',
              id: 'toolu_2',
              name: 'read_records',
              input: { kind: 'other' },
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_1',
              content: '{"count":1}',
            },
            {
              type: 'tool_result',
              tool_use_id: 'toolu_2',
              content: 'plain text',
            },
          ],
        },
      ],
      tools: [
        {
          name: 'read_records',
          description: 'Synthetic tool.',
          input_schema: {
            type: 'object',
            properties: { kind: { type: 'string' } },
            additionalProperties: false,
          },
          strict: true,
        },
      ],
      tool_choice: { type: 'auto', disable_parallel_tool_use: true },
    });
  });

  it('requests JSON schema output through output_config.format and the explicit max_tokens', () => {
    const schema = {
      type: 'object',
      properties: { answer: { type: 'string' } },
    };
    const body = jsonBody(
      wire.generateRequest(key, 'claude-synthetic', {
        messages: [{ role: 'user', content: 'Q' }],
        maxOutputTokens: 23456,
        responseFormat: { name: 'answer', schema },
      }),
    );
    expect(body).toEqual({
      model: 'claude-synthetic',
      max_tokens: 23456,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Q' }] }],
      output_config: {
        format: {
          type: 'json_schema',
          schema: { ...schema, additionalProperties: false },
        },
      },
    });
  });

  it('parses text, tool calls, usage and stop reasons', () => {
    const result = wire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Checking.' },
          {
            type: 'tool_use',
            id: 'toolu_9',
            name: 'read_records',
            input: { kind: 'x' },
          },
        ],
        usage: { input_tokens: 10, output_tokens: 4 },
      },
      toolTurn,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        text: 'Checking.',
        toolCalls: [
          { id: 'toolu_9', name: 'read_records', arguments: { kind: 'x' } },
        ],
        finishReason: 'tool_calls',
        usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
      },
    });
    const length = wire.parseGenerate(
      { type: 'message', stop_reason: 'max_tokens', content: [] },
      { messages: [] },
    );
    expect(length.ok && length.value.finishReason).toBe('length_limit');
  });

  it('returns structured output only from valid JSON text', () => {
    const request = {
      messages: [],
      responseFormat: { name: 'a', schema: { type: 'object' } },
    } as LanguageModelRequest;
    const ok = wire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"answer":"x"}' }],
      },
      request,
    );
    expect(ok.ok && ok.value.structuredOutput).toEqual({ answer: 'x' });
    const bad = wire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'not json' }],
      },
      request,
    );
    expect(!bad.ok && bad.error.code).toBe('malformed_response');
  });

  it('maps refusal to a safety refusal and rejects unknown shapes', () => {
    const refusal = wire.parseGenerate(
      { type: 'message', stop_reason: 'refusal', content: [] },
      { messages: [] },
    );
    expect(!refusal.ok && refusal.error.code).toBe('safety_refusal');
    expect(wire.parseGenerate({ type: 'error' }, { messages: [] }).ok).toBe(
      false,
    );
    const badTool = wire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 1 }],
      },
      { messages: [] },
    );
    expect(!badTool.ok && badTool.error.code).toBe('malformed_response');
  });
});
