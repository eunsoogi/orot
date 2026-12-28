import { optionalNativeModule } from '../../native/requireNativeModule';

interface NativeHttpEventStreamModule {
  addListener: (event: string) => void;
  removeListeners: (count: number) => void;
  start(
    id: string,
    url: string,
    headers: Readonly<Record<string, string>>,
    body: string,
  ): void;
  cancel(id: string): void;
}

/** Resolve the current native bridge on each probe or request; never cache its availability. */
export function nativeHttpEventStreamModule() {
  return optionalNativeModule<NativeHttpEventStreamModule>(
    'HttpEventStreamModule',
  );
}

export function hasNativeHttpEventStreamTransport() {
  const bridge = nativeHttpEventStreamModule();
  return (
    typeof bridge?.start === 'function' && typeof bridge.cancel === 'function'
  );
}
