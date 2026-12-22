import { NativeEventEmitter } from 'react-native';
import { optionalNativeModule } from '../../native/requireNativeModule';
import { ApiConnectionError } from './apiKeyHttp';
import type {
  ApiHttpStreamPacket,
  ApiHttpStreamTransport,
} from './apiKeyProviderTypes';

interface NativeHttpEventStreamModule {
  addListener: (event: string) => void;
  removeListeners: (count: number) => void;
  start(
    id: string,
    url: string,
    headers: Readonly<Record<string, string>>,
    body: string,
    watchedAnswer: boolean,
  ): void;
  cancel(id: string): void;
}

const eventName = 'HttpEventStreamPacket';
let nextRequestId = 0;

/** The iOS delegate refuses redirects before URLSession can replay a key.
 * RN's ordinary fetch has no response-body reader and cannot enforce this. */
export const nativeApiHttpStreamTransport: ApiHttpStreamTransport =
  async function* (request, signal, options) {
    if (signal?.aborted) throw new ApiConnectionError('cancelled');
    const native = optionalNativeModule<NativeHttpEventStreamModule>(
      'HttpEventStreamModule',
    );
    if (!native || request.method !== 'POST' || request.body === undefined)
      throw new ApiConnectionError('unavailable');

    const id = String(++nextRequestId);
    const packets: ApiHttpStreamPacket[] = [];
    let wake: (() => void) | undefined;
    const wakeReader = () => {
      const resume = wake;
      wake = undefined;
      resume?.();
    };
    const subscription = new NativeEventEmitter(native).addListener(
      eventName,
      event => {
        // React Native does not supply event payload types. Our native emitter
        // sends this envelope for each packet from the matching request.
        const packet = event as ApiHttpStreamPacket & { id: string };
        if (packet.id !== id || signal?.aborted) return;
        packets.push(packet);
        wakeReader();
      },
    );
    let stopped = false;
    const stopNative = () => {
      if (stopped) return;
      stopped = true;
      native.cancel(id);
    };
    const abort = () => {
      stopNative();
      wakeReader();
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (signal?.aborted) throw new ApiConnectionError('cancelled');
      native.start(
        id,
        request.url,
        request.headers,
        request.body,
        options?.watchedAnswer === true,
      );
      options?.onTransportDispatch?.();
      while (!signal?.aborted) {
        const packet = packets.shift();
        if (!packet) {
          await new Promise<void>(resolve => {
            wake = resolve;
          });
          continue;
        }
        // The native delegate has already removed a terminal session. Mark
        // that before yielding, as a consumer may return at that exact packet.
        stopped =
          packet.type === 'end' ||
          packet.type === 'failure' ||
          packet.type === 'stalled' ||
          packet.type === 'httpError';
        yield packet;
        if (stopped) return;
      }
      throw new ApiConnectionError('cancelled');
    } finally {
      signal?.removeEventListener('abort', abort);
      subscription.remove();
      stopNative();
    }
  };
