import { DeviceEventEmitter } from 'react-native';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import type { ApiHttpStreamPacket } from '../apiKeyProviderTypes';

const replace = mockNativeModulePerTest('HttpEventStreamModule');

/** Keep the real event subscription, request IDs and iterator cleanup. */
export function observeBridge() {
  const native = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    start: jest.fn(),
    cancel: jest.fn(),
  };
  replace(native);
  return native;
}

export function deliverPacket(id: string, packet: ApiHttpStreamPacket) {
  DeviceEventEmitter.emit('HttpEventStreamPacket', { ...packet, id });
}
