import type { AppleRequestSession } from '@orot/provider-apple';
import { isRecapTransformation } from './recapRequest';
import type {
  LanguageModelInputPart,
  LanguageModelRequest,
} from '@orot/model-runtime';
import {
  compileNativeToolSchema,
  compileResponseSchema,
  type AppleNativeRequest,
} from './schema';
import { readCanonicalHealthPromptWitness } from '../canonicalHealthPromptWitness';
import { compactAppleEvidenceMessage } from './compactEvidenceMessage';
import { createCompactSchemaNames } from './compactSchemaNames';

const safetyInstructions = [
  'Follow the supplied task instructions and use only supplied evidence.',
  'Do not diagnose or give medical or medication-change recommendations.',
];
const preserveSourceProtocol =
  'Preserve supplied source IDs and protocol enum values exactly in structured output.';
const preserveProtocolEnums =
  'Preserve protocol enum values exactly in structured output.';

/** Recap transforms supplied speech; guided schemas and tools are not valid in this profile. */
export function serializeAppleRecapRequest(
  request: LanguageModelRequest,
): AppleNativeRequest {
  if (
    request.responseFormat ||
    request.tools?.length ||
    request.toolChoice ||
    request.messages.some(
      message =>
        message.role === 'tool' ||
        (message.role === 'assistant' && message.toolCalls?.length),
    )
  ) {
    throw codedError(
      'INVALID_REQUEST',
      'Recap transformation accepts plain text only.',
    );
  }
  return { ...serializeAppleRequest(request), profile: 'recap-transformation' };
}

export function serializeAppleRequest(
  request: LanguageModelRequest,
  analysisContextWindow?: number,
  session?: AppleRequestSession,
): AppleNativeRequest {
  const sourcedByApplication =
    request.responseFormat?.sourceAttribution === 'application' &&
    !request.tools?.length &&
    !request.toolChoice &&
    request.messages.every(
      message => message.role === 'system' || message.role === 'user',
    );
  const instructions = [
    [
      ...safetyInstructions,
      sourcedByApplication ? preserveProtocolEnums : preserveSourceProtocol,
    ].join(' '),
  ];
  const conversation: string[] = [];
  for (const message of request.messages) {
    if (message.role === 'tool') {
      conversation.push(
        'Tool result ' +
          message.toolCallId +
          ': ' +
          JSON.stringify(message.result),
      );
      continue;
    }
    const content = textContent(message.content);
    if (message.role === 'system') {
      instructions.push(content);
      continue;
    }
    conversation.push(
      message.role +
        ': ' +
        (message.role === 'user'
          ? compactAppleEvidenceMessage(
              content,
              readCanonicalHealthPromptWitness(message),
            )
          : content),
    );
    if (message.role === 'assistant' && message.toolCalls?.length) {
      conversation.push(
        'Requested tools: ' + JSON.stringify(message.toolCalls),
      );
    }
  }
  if (!conversation.length) {
    throw codedError(
      'INVALID_REQUEST',
      'At least one non-system message is required.',
    );
  }
  const tools = request.tools ?? [];
  if (request.toolChoice === 'required' && !tools.length)
    throw codedError('INVALID_REQUEST', 'Required tool selection needs tools.');
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool.name || names.has(tool.name)) {
      throw codedError(
        'INVALID_REQUEST',
        'Tool names must be present and unique.',
      );
    }
    names.add(tool.name);
  }
  // The SDK gets these same descriptions from its registered Tools. Guided
  // compatibility still needs the full textual inventory in its instructions.
  const nativeToolInstructions = tools.length
    ? instructions.join('\n\n')
    : undefined;
  if (tools.length) {
    instructions.push(
      [
        'Available tools:',
        ...tools.map(
          tool =>
            tool.name +
            ': ' +
            (tool.description?.trim() || 'No description provided.'),
        ),
      ].join('\n'),
    );
  }
  const linked = session === 'repeat' ? [] : request.messages;
  const format = request.responseFormat;
  const compactSchemaNames = createCompactSchemaNames();
  const mode =
    request.toolChoice === 'required'
      ? 'tools'
      : tools.length
        ? format
          ? 'mixed'
          : 'tools'
        : format
          ? 'structured'
          : 'text';
  return {
    ...(analysisContextWindow === undefined ? {} : { analysisContextWindow }),
    ...(session === 'fresh' && { freshLookupSession: true as const }),
    instructions: instructions.join('\n\n'),
    ...(nativeToolInstructions === undefined ? {} : { nativeToolInstructions }),
    prompt: conversation.join('\n'),
    mode,
    schema: compileResponseSchema(
      tools,
      format?.schema,
      format?.name,
      request.toolChoice === 'required',
    ),
    toolNames: tools.map(tool => tool.name),
    maxOutputTokens: request.maxOutputTokens,
    temperature: request.temperature,
    // Keep real Tool parameters and callback identities outside generated answer JSON.
    nativeTools: tools.map((tool, index) => ({
      name: tool.name,
      description:
        tool.description?.trim() || 'Run the requested evidence operation.',
      parameters: compactSchemaNames(
        compileNativeToolSchema(tool, index),
        tool.inputSchema,
      ),
    })),
    nativeResponseSchema: format
      ? compactSchemaNames(
          compileResponseSchema([], format.schema, format.name)!,
          format.schema,
        )
      : undefined,
    nativeToolChoice: request.toolChoice === 'required' ? 'required' : 'auto',
    // The prompt above already holds every tool result. These two fields only resume a
    // native call that waits for its result, and a repeated request has none waiting.
    nativeToolCalls: linked.flatMap(message =>
      message.role === 'assistant' ? (message.toolCalls ?? []) : [],
    ),
    nativeToolResults: linked.flatMap(message =>
      message.role === 'tool'
        ? [{ toolCallId: message.toolCallId, result: message.result }]
        : [],
    ),
  };
}

function textContent(
  content: string | readonly LanguageModelInputPart[],
): string {
  if (typeof content === 'string') return content;
  return content
    .map(part => {
      if (part.type !== 'text') {
        throw codedError(
          'UNSUPPORTED_INPUT',
          'Apple Foundation Models accepts text input only.',
        );
      }
      return part.text;
    })
    .join('\n');
}

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** Keep the verified page projection separate from the SDK callback. */
export function serializeApplePage(
  request: LanguageModelRequest,
  session?: AppleRequestSession,
): AppleNativeRequest {
  const wire = serializeAppleRequest(request, undefined, session);
  const messages = request.messages.filter(
    m => m.role === 'system' || m.role === 'user',
  );
  const { nativeToolCalls, nativeToolResults } = serializeAppleRequest(request);
  return {
    ...wire,
    prompt: serializeAppleRequest({ ...request, messages }).prompt,
    ...(session === 'repeat' && {
      pageRepeat: { nativeToolCalls, nativeToolResults },
    }),
  };
}

export function serializeAppleRecapTurn(
  request: LanguageModelRequest,
  session?: AppleRequestSession,
) {
  return isRecapTransformation(request) &&
    !request.responseFormat &&
    (request.tools?.length || request.messages.some(m => m.role === 'tool'))
    ? serializeAppleRequest(request, undefined, session)
    : serializeAppleRecapRequest(request);
}
