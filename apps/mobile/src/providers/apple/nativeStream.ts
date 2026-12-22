import { NativeEventEmitter } from 'react-native';
import type { AppleNativeStreamPacket } from '@orot/provider-apple';

interface NativeAppleEvent {
  readonly requestId: string;
  readonly packet: AppleNativeStreamPacket;
}

type NativeStreamModule = NonNullable<
  ConstructorParameters<typeof NativeEventEmitter>[0]
> & {
  startStream(request: object, requestId: string): void;
  cancel(requestId: string): void;
};

/** One event emitter per native module. The bridge owns the module lookup. */
export function appleNativeStreams(nativeModule?: NativeStreamModule | null) {
  const emitter = nativeModule
    ? new NativeEventEmitter(nativeModule)
    : undefined;
  return createNativeStream;

  async function* createNativeStream(
    request: object,
    requestId: string,
    cancelGeneration = () => nativeModule?.cancel(requestId),
  ): AsyncIterable<AppleNativeStreamPacket> {
    if (!nativeModule || !emitter) {
      yield {
        type: 'error',
        code: 'NATIVE_MODULE_UNAVAILABLE',
        message: 'Apple Foundation Models native bridge is not registered.',
      };
      return;
    }

    const packets: AppleNativeStreamPacket[] = [];
    let wake: (() => void) | undefined;
    let terminal = false;
    const subscription = emitter.addListener(
      'AppleFoundationModelsEvent',
      (...args: readonly Object[]) => {
        const event = args[0] as unknown as NativeAppleEvent | undefined;
        if (!event || event.requestId !== requestId || !isPacket(event.packet))
          return;
        packets.push(event.packet);
        wake?.();
        wake = undefined;
      },
    );

    try {
      nativeModule.startStream(request, requestId);
      while (!terminal) {
        if (packets.length === 0) {
          await new Promise<void>(resolve => {
            wake = resolve;
          });
        }
        const packet = packets.shift();
        if (!packet) continue;
        terminal =
          packet.type === 'completed' ||
          packet.type === 'cancelled' ||
          packet.type === 'error';
        yield packet;
      }
    } finally {
      subscription.remove();
      if (!terminal) cancelGeneration();
    }
  }
}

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
function isPacket(value: unknown): value is AppleNativeStreamPacket {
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
