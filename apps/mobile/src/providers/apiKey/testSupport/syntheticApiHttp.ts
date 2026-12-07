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

/** In-memory replacement for the Keychain module, keyed by service. */
export function syntheticKeychain() {
  const items = new Map<
    string,
    { account: string; password: string; accessible?: string }
  >();
  return {
    items,
    module: {
      ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
      getGenericPassword: jest.fn(async ({ service }: { service: string }) => {
        const item = items.get(service);
        return item
          ? { username: item.account, password: item.password }
          : false;
      }),
      setGenericPassword: jest.fn(
        async (
          account: string,
          password: string,
          options: { service: string; accessible?: string },
        ) => {
          items.set(options.service, {
            account,
            password,
            accessible: options.accessible,
          });
          return { service: options.service, storage: 'synthetic' };
        },
      ),
      resetGenericPassword: jest.fn(
        async ({ service }: { service: string }) => {
          items.delete(service);
          return true;
        },
      ),
    },
  };
}

export const syntheticAnthropicKey = 'synthetic-anthropic-key-000';
export const syntheticGeminiKey = 'synthetic-gemini-key-000';
