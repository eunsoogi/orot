import type { LanguageModelRequest, ToolCall } from '@orot/model-runtime';
import type {
  ApiHttpStreamPacket,
  ApiKeyProviderId,
} from '../apiKeyProviderTypes';

export const streamKey = 'synthetic-stream-key';
export const streamToolCall: ToolCall = {
  id: 'call-1',
  name: 'read_records',
  arguments: { count: 2 },
};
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
const claudeTextStart = {
  type: 'content_block_start',
  index: 0,
  content_block: { type: 'text', text: '' },
};
const claudeText = [
  claudeStart,
  claudeTextStart,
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

/** At the output limit, or when the context window filled. Gemini names both the same. */
type EndedEarly = 'limited' | 'window';
const stopReason = (finish: 'complete' | 'pending' | EndedEarly) =>
  finish === 'window'
    ? 'model_context_window_exceeded'
    : finish === 'limited'
      ? 'max_tokens'
      : 'end_turn';

/** Native frames for a split structured response. A withheld terminal lets
 * the test prove cancellation before any subsequent output is available. */
export function textFrames(
  id: ApiKeyProviderId,
  chunks: readonly string[],
  finish: 'complete' | 'pending' | EndedEarly = 'complete',
) {
  const limited = finish === 'limited' || finish === 'window';
  const pending = finish === 'pending';
  if (id === 'gemini-api')
    return [
      ...chunks.map(text => ({
        candidates: [{ content: { parts: [{ text }] } }],
      })),
      ...(pending
        ? []
        : [
            limited
              ? { candidates: [{ finishReason: 'MAX_TOKENS' }] }
              : geminiFinish,
          ]),
    ];
  return [
    claudeStart,
    claudeTextStart,
    ...chunks.map(text => ({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    })),
    ...(pending
      ? []
      : [
          { type: 'content_block_stop', index: 0 },
          {
            type: 'message_delta',
            delta: { stop_reason: stopReason(finish) },
          },
          claudeStop,
        ]),
  ];
}

/** A text answer, as the non-streaming endpoint returns it. */
export function textReply(
  id: ApiKeyProviderId,
  text: string,
  finish: 'complete' | EndedEarly = 'complete',
) {
  if (id === 'gemini-api')
    return {
      candidates: [
        {
          finishReason: finish === 'complete' ? 'STOP' : 'MAX_TOKENS',
          content: { role: 'model', parts: [{ text }] },
        },
      ],
    };
  return {
    type: 'message',
    stop_reason: stopReason(finish),
    content: [{ type: 'text', text }],
  };
}

/** The same tool selection can arrive as a completed request or an SSE turn. */
export function toolReply(id: ApiKeyProviderId, call: ToolCall) {
  const { name, id: callId, arguments: input } = call;
  if (id === 'gemini-api') {
    const parts = [{ functionCall: { id: callId, name, args: input } }];
    const json = { candidates: [{ content: { parts }, finishReason: 'STOP' }] };
    return { json, frames: [json] };
  }
  const tool = { type: 'tool_use', id: callId, name, input };
  return {
    json: { type: 'message', stop_reason: 'tool_use', content: [tool] },
    frames: [
      claudeStart,
      { type: 'content_block_start', index: 0, content_block: tool },
      { type: 'content_block_stop', index: 0 },
      claudeFinish,
      claudeStop,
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
