import { syntheticDirectJPEG } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import {
  createAppleImageInputPort,
  type AppleImageNative,
  type AppleImageRequest,
} from '../imageInput';

type Analyze = (request: AppleImageRequest, id: string) => Promise<unknown>;

/** The Apple image port against a scripted native module; no SDK or device. */
const request = (signal = new AbortController().signal) => ({
  text: '메뉴만',
  jpegBase64s: [syntheticDirectJPEG],
  signal,
  isCurrent: () => true,
});

test('each route names itself at the native boundary and returns trimmed text', async () => {
  const native = {
    analyzeImages: jest.fn<ReturnType<Analyze>, Parameters<Analyze>>(
      async () => ({ text: ' 김치찌개 ' }),
    ),
    getImageInputSupport: jest.fn(async () => 'supported'),
    cancel: jest.fn(),
  } satisfies AppleImageNative;
  const local = createAppleImageInputPort('on-device', 'm', () => native);
  const cloud = createAppleImageInputPort(
    'private-cloud-compute',
    'm',
    () => native,
  );
  expect(local.destination).toBe('on-device');
  expect(cloud.destination).toBe('remote');
  await expect(local.send(request())).resolves.toBe('김치찌개');
  await expect(cloud.send(request())).resolves.toBe('김치찌개');
  expect(native.analyzeImages.mock.calls.map(([body]) => body)).toEqual([
    {
      route: 'on-device',
      prompt: '메뉴만',
      jpegBase64s: [syntheticDirectJPEG],
    },
    {
      route: 'private-cloud-compute',
      prompt: '메뉴만',
      jpegBase64s: [syntheticDirectJPEG],
    },
  ]);
});

test('cancellation cancels the native request and returns no text', async () => {
  let finish: (value: unknown) => void = () => undefined;
  const native = {
    analyzeImages: jest.fn<ReturnType<Analyze>, Parameters<Analyze>>(
      () => new Promise<unknown>(resolve => (finish = resolve)),
    ),
    cancel: jest.fn(() => finish({ text: 'late' })),
  } satisfies AppleImageNative;
  const port = createAppleImageInputPort('on-device', 'm', () => native);
  const controller = new AbortController();
  const sent = port.send(request(controller.signal));
  controller.abort();
  await expect(sent).resolves.toBeNull();
  expect(native.cancel).toHaveBeenCalledWith(
    native.analyzeImages.mock.calls[0]![1],
  );
});

test('a missing bridge, a stale owner or an invalid photo never reaches native', async () => {
  const native = {
    analyzeImages: jest.fn(async () => ({ text: 'x' })),
    cancel: jest.fn(),
  } satisfies AppleImageNative;
  const port = createAppleImageInputPort('on-device', 'm', () => native);
  await expect(port.support!()).resolves.toBe('unavailable');
  await expect(
    createAppleImageInputPort('on-device', 'm', () => undefined).send(
      request(),
    ),
  ).resolves.toBeNull();
  await expect(
    port.send({ ...request(), isCurrent: () => false }),
  ).resolves.toBeNull();
  await expect(
    port.send({ ...request(), jpegBase64s: ['not-a-jpeg'] }),
  ).resolves.toBeNull();
  expect(native.analyzeImages).not.toHaveBeenCalled();
});

test('native failures map to the closed provider codes', async () => {
  const onFailure = jest.fn();
  const native = {
    analyzeImages: jest.fn(async () => {
      throw Object.assign(new Error('quota'), { code: 'PCC_QUOTA_EXCEEDED' });
    }),
    cancel: jest.fn(),
  } satisfies AppleImageNative;
  const port = createAppleImageInputPort(
    'private-cloud-compute',
    'm',
    () => native,
  );
  await expect(port.send({ ...request(), onFailure })).resolves.toBeNull();
  expect(onFailure).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'rate_limited' }),
  );
});
