import type { AppleNativeStreamPacket } from '@orot/provider-apple';

export async function* singleError(
  error: unknown,
): AsyncIterable<AppleNativeStreamPacket> {
  const value = error as { code?: unknown; message?: unknown };
  yield {
    type: 'error',
    code: typeof value?.code === 'string' ? value.code : 'INVALID_REQUEST',
    message:
      typeof value?.message === 'string'
        ? value.message
        : 'Apple model request is invalid.',
  };
}

export function isPacket(value: unknown): value is AppleNativeStreamPacket {
  if (!value || typeof value !== 'object') return false;
  const packet = value as Record<string, unknown>;
  if (packet.type === 'snapshot') return typeof packet.text === 'string';
  if (packet.type === 'completed') return Boolean(packet.response);
  if (packet.type === 'cancelled') return true;
  return (
    packet.type === 'error' &&
    typeof packet.code === 'string' &&
    typeof packet.message === 'string'
  );
}

export function bridgeUnavailable(): Error {
  return Object.assign(
    new Error('Apple Foundation Models native bridge is not registered.'),
    { code: 'NATIVE_MODULE_UNAVAILABLE' },
  );
}
