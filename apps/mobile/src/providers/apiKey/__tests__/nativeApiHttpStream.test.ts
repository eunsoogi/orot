import { installNativeModule } from '../../../../test-support/installNativeModule';
import {
  hasMenuResponsesTransport,
  loadMenuResponsesOptions,
} from '../../openAiResponses/openAiResponsesMenuAdapter';
import { deliverPacket, observeBridge } from '../testSupport/httpStreamBridge';
import type { ApiHttpRequest } from '../apiKeyProviderTypes';
import { nativeApiHttpStreamTransport } from '../nativeApiHttpStream';

const outbound: ApiHttpRequest = {
  url: 'https://example.test/generated-stream',
  method: 'POST',
  body: '{}',
  headers: { authorization: 'Bearer synthetic-key' },
};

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
  deliverPacket(id, {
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
  deliverPacket(secondId, {
    type: 'lines',
    lines: ['second'],
  });
  deliverPacket(firstId, {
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

it('reports the handoff once, after the native request starts', async () => {
  const native = observeBridge();
  const onTransportDispatch = jest.fn(() => {
    expect(native.start).toHaveBeenCalledTimes(1);
  });
  const iterator = nativeApiHttpStreamTransport(outbound, undefined, {
    onTransportDispatch,
  })[Symbol.asyncIterator]();
  const pending = iterator.next();
  const id = native.start.mock.calls[0]![0] as string;
  expect(onTransportDispatch).toHaveBeenCalledTimes(1);
  deliverPacket(id, { type: 'end' });
  await pending;
  expect(onTransportDispatch).toHaveBeenCalledTimes(1);
});

it('menu availability follows the current bridge without changing absent stream behavior', async () => {
  const restoreMissing = installNativeModule(
    'HttpEventStreamModule',
    undefined,
  );
  try {
    expect(hasMenuResponsesTransport()).toBe(false);
    await expect(loadMenuResponsesOptions()).resolves.toEqual([]);
    await expect(
      nativeApiHttpStreamTransport(outbound)[Symbol.asyncIterator]().next(),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    const restorePartial = installNativeModule('HttpEventStreamModule', {
      start: jest.fn(),
    });
    try {
      expect(hasMenuResponsesTransport()).toBe(false);
      await expect(loadMenuResponsesOptions()).resolves.toEqual([]);
    } finally {
      restorePartial();
    }
    const restoreComplete = installNativeModule('HttpEventStreamModule', {
      start: jest.fn(),
      cancel: jest.fn(),
    });
    try {
      expect(hasMenuResponsesTransport()).toBe(true);
    } finally {
      restoreComplete();
    }
    expect(hasMenuResponsesTransport()).toBe(false);
  } finally {
    restoreMissing();
  }
});
