import type { LanguageModelRequest } from '@orot/model-runtime';
import { geminiGenerateContentWire as wire } from '../geminiGenerateContentWire';
import {
  jsonBody,
  syntheticGeminiKey as key,
} from '../testSupport/syntheticApiHttp';

// Request shapes are compared with the official generateContent reference:
// https://ai.google.dev/api/generate-content
const toolTurn: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Synthetic system instruction.' },
    { role: 'user', content: 'Synthetic question.' },
    {
      role: 'assistant',
      content: 'Looking.',
      toolCalls: [
        { id: 'remote-call-1', name: 'read_records', arguments: { kind: 'a' } },
        { id: 'orot-gemini-call-2', name: 'count_records', arguments: {} },
      ],
    },
    { role: 'tool', toolCallId: 'remote-call-1', result: { count: 1 } },
    { role: 'tool', toolCallId: 'orot-gemini-call-2', result: 3 },
  ],
  tools: [
    {
      name: 'read_records',
      description: 'Synthetic.',
      inputSchema: { type: 'object' },
    },
    { name: 'count_records', inputSchema: { type: 'object' } },
  ],
  toolChoice: 'required',
  maxOutputTokens: 256,
};

describe('Gemini generateContent wire format', () => {
  it('builds a documented request with the key only in x-goog-api-key', () => {
    const request = wire.generateRequest(key, 'gemini-synthetic', toolTurn);
    expect(request.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-synthetic:generateContent',
    );
    expect(request.headers).toEqual({
      'x-goog-api-key': key,
      'content-type': 'application/json',
    });
    expect(request.url).not.toContain('key=');
    expect(request.body).not.toContain(key);
    expect(jsonBody(request)).toEqual({
      contents: [
        { role: 'user', parts: [{ text: 'Synthetic question.' }] },
        {
          role: 'model',
          parts: [
            { text: 'Looking.' },
            {
              functionCall: {
                id: 'remote-call-1',
                name: 'read_records',
                args: { kind: 'a' },
              },
            },
            { functionCall: { name: 'count_records', args: {} } },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: 'remote-call-1',
                name: 'read_records',
                response: { count: 1 },
              },
            },
            {
              functionResponse: {
                name: 'count_records',
                response: { result: 3 },
              },
            },
          ],
        },
      ],
      systemInstruction: { parts: [{ text: 'Synthetic system instruction.' }] },
      tools: [
        {
          functionDeclarations: [
            {
              name: 'read_records',
              description: 'Synthetic.',
              parametersJsonSchema: { type: 'object' },
            },
            {
              name: 'count_records',
              description: 'count_records',
              parametersJsonSchema: { type: 'object' },
            },
          ],
        },
      ],
      toolConfig: { functionCallingConfig: { mode: 'ANY' } },
      generationConfig: { maxOutputTokens: 256 },
    });
  });

  it('requests JSON output through responseMimeType and responseJsonSchema', () => {
    const schema = {
      type: 'object',
      properties: { answer: { type: 'string' } },
    };
    expect(
      jsonBody(
        wire.generateRequest(key, 'gemini-synthetic', {
          messages: [{ role: 'user', content: 'Q' }],
          responseFormat: { name: 'answer', schema },
          temperature: 0,
        }),
      ),
    ).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'Q' }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
      },
    });
  });

  it('parses text and function calls, inventing local ids only when absent', () => {
    const result = wire.parseGenerate(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              role: 'model',
              parts: [
                { text: 'thinking', thought: true },
                { text: 'Answer.' },
                { functionCall: { name: 'read_records', args: { kind: 'b' } } },
                { functionCall: { id: 'remote-7', name: 'count_records' } },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 5,
          candidatesTokenCount: 2,
          totalTokenCount: 9,
        },
      },
      toolTurn,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        text: 'Answer.',
        toolCalls: [
          {
            id: expect.stringMatching(/^orot-gemini-call-/),
            name: 'read_records',
            arguments: { kind: 'b' },
          },
          { id: 'remote-7', name: 'count_records', arguments: {} },
        ],
        finishReason: 'tool_calls',
        usage: { inputTokens: 5, outputTokens: 2, totalTokens: 9 },
      },
    });
  });

  it('returns structured output and maps length, safety and malformed results', () => {
    const structured = wire.parseGenerate(
      {
        candidates: [
          { finishReason: 'STOP', content: { parts: [{ text: '{"a":1}' }] } },
        ],
      },
      {
        messages: [],
        responseFormat: { name: 'a', schema: { type: 'object' } },
      },
    );
    expect(structured.ok && structured.value.structuredOutput).toEqual({
      a: 1,
    });
    const length = wire.parseGenerate(
      {
        candidates: [
          { finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'cut' }] } },
        ],
      },
      { messages: [] },
    );
    expect(length.ok && length.value.finishReason).toBe('length_limit');
    const blocked = wire.parseGenerate(
      { promptFeedback: { blockReason: 'SAFETY' } },
      { messages: [] },
    );
    expect(!blocked.ok && blocked.error.code).toBe('safety_refusal');
    const unsafe = wire.parseGenerate(
      { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] },
      { messages: [] },
    );
    expect(!unsafe.ok && unsafe.error.code).toBe('safety_refusal');
    const badCall = wire.parseGenerate(
      {
        candidates: [
          { finishReason: 'MALFORMED_FUNCTION_CALL', content: { parts: [] } },
        ],
      },
      { messages: [] },
    );
    expect(!badCall.ok && badCall.error.code).toBe('malformed_response');
  });
});
