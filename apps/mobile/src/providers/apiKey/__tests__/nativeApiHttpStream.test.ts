import { DeviceEventEmitter, NativeModules } from 'react-native';
import type { ApiHttpRequest } from '../apiKeyProviderTypes';
import { nativeApiHttpStreamTransport } from '../nativeApiHttpStream';

const outbound: ApiHttpRequest = {
  url: 'https://example.test/generated-stream',
  method: 'POST',
  body: '{}',
  headers: { authorization: 'Bearer synthetic-key' },
};
const packetEvent = 'HttpEventStreamPacket';
const previousNativeModule = NativeModules.HttpEventStreamModule;

function observeBridge() {
  const native = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    start: jest.fn(),
    cancel: jest.fn(),
  };
  NativeModules.HttpEventStreamModule = native;
  return native;
}

afterEach(() => {
  if (previousNativeModule === undefined)
    delete NativeModules.HttpEventStreamModule;
  else NativeModules.HttpEventStreamModule = previousNativeModule;
});

it('cancels a pending native read and ignores packets that arrive afterward', async () => {
  const native = observeBridge();
  const controller = new AbortController();
  const iterator = nativeApiHttpStreamTransport(outbound, controller.signal)[
    Symbol.asyncIterator
  ]();
  const pending = iterator.next();
  const id = native.start.mock.calls[0]![0] as string;
  expect(native.start).toHaveBeenCalledWith(
    id,
    outbound.url,
    outbound.headers,
    outbound.body,
  );
  controller.abort();
  DeviceEventEmitter.emit(packetEvent, {
    id,
    type: 'lines',
    lines: ['late packet'],
  });
  await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
  expect(native.cancel).toHaveBeenCalledTimes(1);
  expect(native.cancel).toHaveBeenCalledWith(id);
  expect(native.removeListeners).toHaveBeenCalledWith(1);
});

it('isolates simultaneous streams and closes both listeners on completion', async () => {
  const native = observeBridge();
  const first = nativeApiHttpStreamTransport(outbound)[Symbol.asyncIterator]();
  const second = nativeApiHttpStreamTransport(outbound)[Symbol.asyncIterator]();
  const firstRead = first.next();
  const secondRead = second.next();
  const firstId = native.start.mock.calls[0]![0] as string;
  const secondId = native.start.mock.calls[1]![0] as string;
  expect(firstId).not.toBe(secondId);
  DeviceEventEmitter.emit(packetEvent, {
    id: secondId,
    type: 'lines',
    lines: ['second'],
  });
  DeviceEventEmitter.emit(packetEvent, {
    id: firstId,
    type: 'lines',
    lines: ['first'],
  });
  await expect(firstRead).resolves.toMatchObject({
    value: { lines: ['first'] },
  });
  await expect(secondRead).resolves.toMatchObject({
    value: { lines: ['second'] },
  });
  await first.return?.();
  await second.return?.();
  expect(native.cancel.mock.calls).toEqual([[firstId], [secondId]]);
  expect(native.removeListeners).toHaveBeenCalledTimes(2);
});
