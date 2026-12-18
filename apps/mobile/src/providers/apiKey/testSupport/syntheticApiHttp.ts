import type {
  ApiHttpRequest,
  ApiHttpResponse,
  ApiHttpTransport,
} from '../apiKeyProviderTypes';
import { ApiConnectionError } from '../apiKeyHttp';

/** Synthetic HTTP double: records every request and replies from a scripted queue.
 * No network access, real key or real model is involved. */
export function syntheticApiHttp(
  ...replies: readonly (ApiHttpResponse | 'offline')[]
) {
  const requests: ApiHttpRequest[] = [];
  const queue = [...replies];
  const transport: ApiHttpTransport = async request => {
    requests.push(request);
    const reply = queue.shift();
    if (!reply) throw new Error('Unexpected synthetic request');
    if (reply === 'offline') throw new ApiConnectionError('network');
    return reply;
  };
  return { transport, requests };
}

export function jsonBody(request: ApiHttpRequest | undefined): unknown {
  return request?.body === undefined ? undefined : JSON.parse(request.body);
}

export { syntheticKeychain } from '../../../../test-support/keychainMock';

/** A synthetic row in the documented Anthropic Models API format. */
export function syntheticAnthropicModel(
  id: string,
  metadata: Record<string, unknown> = {},
) {
  return { id, type: 'model', lifecycle: 'active', ...metadata };
}

export const syntheticAnthropicKey = 'synthetic-anthropic-key-000';
export const syntheticGeminiKey = 'synthetic-gemini-key-000';
