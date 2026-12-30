import {
  captureDirectPhotoGroup,
  readTerminalGenerationLimit,
  type ProviderError,
} from '@orot/model-runtime';
import { createSseFrameReader, parseStreamJson } from '../apiKey/apiKeySse';
import type {
  ApiHttpRequest,
  ApiHttpStreamTransport,
} from '../apiKey/apiKeyProviderTypes';
import { isRecord } from '../apiKey/wireJson';
import {
  ApiConnectionError,
  ApiContextRefusalError,
  contextRefusalError,
  providerErrorFor,
} from '../apiKey/apiKeyHttp';
import { incompleteResponsesFailure } from './openAiResponsesTerminal';
import {
  isOpenAiResponsesHttpContextRefusal,
  responsesStreamFailure,
} from './openAiResponsesFailure';

import { isResponsesCatalogModelId } from './openAiResponsesIdentity';

const endpoint = 'https://api.openai.com/v1/responses';

export function responsesPhotoRequest(
  key: string,
  model: string,
  text: string,
  jpegBase64s: readonly string[],
): ApiHttpRequest | null {
  const photos = captureDirectPhotoGroup(jpegBase64s);
  if (
    !isResponsesCatalogModelId(model) ||
    !photos ||
    !text.trim() ||
    text.length > 4000 ||
    key.length > 4096 ||
    !/^[\x21-\x7e]+$/.test(key)
  )
    return null;
  return {
    method: 'POST',
    url: endpoint,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model,
      store: false,
      stream: true,
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text },
            ...photos.map(data => ({
              type: 'input_image',
              detail: 'auto',
              image_url: 'data:image/jpeg;base64,' + data,
            })),
          ],
        },
      ],
    }),
  };
}

/** Only a complete final assistant text is evidence. Partial deltas, refusal,
 * incomplete output and tool output never become menu names. */
function completedPhotoText(event: Record<string, unknown>): string | null {
  const response = event.response;
  if (
    !isRecord(response) ||
    response.status !== 'completed' ||
    !Array.isArray(response.output)
  )
    return null;
  const parts: string[] = [];
  let answer = false;
  for (const item of response.output) {
    if (!isRecord(item)) return null;
    if (item.type === 'reasoning') continue;
    if (
      item.type !== 'message' ||
      item.role !== 'assistant' ||
      item.status !== 'completed' ||
      !Array.isArray(item.content)
    )
      return null;
    if (answer) return null;
    answer = true;
    for (const part of item.content) {
      if (
        !isRecord(part) ||
        part.type !== 'output_text' ||
        typeof part.text !== 'string'
      )
        return null;
      parts.push(part.text);
    }
  }
  return parts.join('\n').trim() || null;
}

export async function readResponsesPhoto(
  transport: ApiHttpStreamTransport,
  request: ApiHttpRequest,
  signal: AbortSignal,
  current: () => boolean,
  /** The service replied, but with an error or without a usable final text. */
  onErrorReply?: (error: ProviderError) => void,
): Promise<string | null> {
  if (signal.aborted || !current()) return null;
  const unavailable: ProviderError = {
    code: 'provider_unavailable',
    message: 'The Responses API replied without a menu.',
    retryable: false,
  };
  const reject = (error: ProviderError = unavailable) => {
    onErrorReply?.(error);
    return null;
  };
  const frame = createSseFrameReader();
  let opened = false;
  let responseId: string | undefined;
  let terminal: string | undefined;
  for await (const packet of transport(request, signal)) {
    if (signal.aborted || !current()) return null;
    if (packet.type === 'httpError') {
      let json: unknown;
      try {
        json = JSON.parse(packet.body);
      } catch {
        /* A malformed error body does not establish a context refusal. */
      }
      if (isOpenAiResponsesHttpContextRefusal(packet.status, json)) {
        reject(contextRefusalError());
        throw new ApiContextRefusalError();
      }
      const error = new ApiConnectionError(
        packet.status === 401 || packet.status === 403
          ? 'invalid-key'
          : packet.status === 429
            ? 'rate-limited'
            : packet.status === 400
              ? 'invalid-request'
              : 'unavailable',
      );
      reject(providerErrorFor(error.kind, 'OpenAI API'));
      throw error;
    }
    if (packet.type === 'failure') return null;
    if (packet.type === 'end') return terminal ?? null;
    if (packet.type === 'open') {
      if (opened) return null;
      opened = true;
      continue;
    }
    if (!opened) return null;
    for (const line of packet.lines) {
      const json = frame(line);
      if (json === undefined) continue;
      const event = parseStreamJson(json);
      if (!isRecord(event) || terminal !== undefined) return reject();
      if (
        event.type === 'response.created' ||
        event.type === 'response.completed'
      ) {
        const response = event.response;
        const id = isRecord(response) ? response.id : undefined;
        if (typeof id !== 'string' || !id || id.length > 256) return reject();
        if (event.type === 'response.created' && responseId !== undefined)
          return reject();
        if (responseId !== undefined && responseId !== id) return reject();
        responseId = id;
      }
      if (event.type === 'response.completed') {
        const text = completedPhotoText(event);
        if (!text) return reject();
        terminal = text;
      }
      if (event.type === 'response.failed' || event.type === 'error') {
        const failure = responsesStreamFailure(event, responseId);
        return reject(
          failure instanceof ApiContextRefusalError
            ? contextRefusalError()
            : unavailable,
        );
      }
      if (event.type === 'response.incomplete') {
        const response = event.response;
        if (
          isRecord(response) &&
          response.status === 'incomplete' &&
          responseId !== undefined &&
          response.id === responseId
        ) {
          const failure = incompleteResponsesFailure(response);
          if (
            !failure.ok &&
            readTerminalGenerationLimit(failure.error) === 'generation_length'
          )
            return reject({
              code: 'output_length_limit',
              message: 'The selected model ended its output early.',
              retryable: false,
            });
        }
        return reject();
      }
    }
  }
  return null;
}
