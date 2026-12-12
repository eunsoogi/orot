import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ApiHttpStreamPacket } from '../apiKeyProviderTypes';

export const streamKey = 'synthetic-stream-key';
export const streamRequest: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'Synthetic question.' }],
  tools: [
    {
      name: 'read_records',
      description: 'Synthetic tool.',
      inputSchema: {
        type: 'object',
        properties: { count: { type: 'number' } },
      },
    },
  ],
};

const claudeStart = {
  type: 'message_start',
  message: { type: 'message', usage: { input_tokens: 7 } },
};
const claudeStop = { type: 'message_stop' };
const claudeFinish = {
  type: 'message_delta',
  delta: { stop_reason: 'tool_use' },
  usage: { output_tokens: 3 },
};
const claudeText = [
  claudeStart,
  {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  },
  { type: 'future_event' },
  {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: '안녕' },
  },
  {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: '하세요' },
  },
  { type: 'content_block_stop', index: 0 },
];
const claudeCall = [
  {
    type: 'content_block_start',
    index: 1,
    content_block: {
      type: 'tool_use',
      id: 'call-1',
      name: 'read_records',
      input: {},
    },
  },
  {
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'input_json_delta', partial_json: '{"cou' },
  },
  {
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'input_json_delta', partial_json: 'nt":2}' },
  },
  { type: 'content_block_stop', index: 1 },
];
const geminiText = [
  {
    candidates: [
      {
        content: {
          parts: [{ thought: true, text: 'private thought' }, { text: '안녕' }],
        },
      },
    ],
  },
  { candidates: [{ content: { parts: [{ text: '하세요' }] } }] },
];
const geminiCall = {
  candidates: [
    {
      content: {
        parts: [
          {
            functionCall: {
              id: 'call-1',
              name: 'read_records',
              args: { count: 2 },
            },
            thoughtSignature: 'c3ludGhldGlj',
          },
        ],
      },
    },
  ],
};
const geminiFinish = { candidates: [{ finishReason: 'STOP' }] };
const geminiUsage = {
  usageMetadata: {
    promptTokenCount: 7,
    candidatesTokenCount: 3,
    totalTokenCount: 10,
  },
};

export function streamFrame(json: unknown): ApiHttpStreamPacket {
  return {
    type: 'lines',
    lines: [
      ': heartbeat',
      'event: message',
      `data: ${JSON.stringify(json)}`,
      '',
    ],
  };
}

export const streamCases = [
  {
    id: 'anthropic-api',
    frames: [...claudeText, ...claudeCall, claudeFinish, claudeStop],
    truncated: [...claudeText, ...claudeCall, claudeFinish],
    url: 'https://api.anthropic.com/v1/messages',
    authHeader: { authorization: `Bearer ${streamKey}` },
    error: {
      type: 'error',
      error: { type: 'overloaded_error', message: streamKey },
    },
  },
  {
    id: 'gemini-api',
    frames: [...geminiText, geminiCall, geminiFinish, geminiUsage],
    truncated: [...geminiText, geminiCall],
    url: 'https://generativelanguage.googleapis.com/v1beta/models/synthetic-model:streamGenerateContent?alt=sse',
    authHeader: { 'x-goog-api-key': streamKey },
    error: { error: { status: 'UNAVAILABLE', message: streamKey } },
  },
] as const;
