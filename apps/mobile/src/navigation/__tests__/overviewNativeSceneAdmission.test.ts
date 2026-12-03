import type { OverviewScenePort } from '../overviewNativeSceneAdmission';
import { waitForOverviewScene } from '../overviewNativeSceneAdmission';

function sceneHarness() {
  let active = true;
  let owner = true;
  let change: (() => void) | undefined;
  let observer: Parameters<OverviewScenePort['subscribe']>[0] | undefined;
  const off = jest.fn();
  const offApp = jest.fn();
  const abort = new AbortController();
  const read = jest.fn<Promise<unknown>, []>().mockResolvedValue('pending');
  const result = waitForOverviewScene(
    {
      read,
      subscribe(listener) {
        observer = listener;
        return off;
      },
    },
    abort.signal,
    () => owner,
    () => active,
    listener => {
      change = listener;
      return offApp;
    },
  );
  const flush = async () => {
    for (let step = 0; step < 8; step++) await Promise.resolve();
  };
  return {
    result,
    read,
    off,
    offApp,
    abort,
    flush,
    wake: () => observer?.('changed'),
    retire: () => observer?.('retired'),
    away: () => {
      active = false;
      change?.();
    },
    replace: () => {
      owner = false;
    },
  };
}

test('does not treat React active or a wake alone as native permission', async () => {
  const f = sceneHarness();
  const resolved = jest.fn();
  f.result.then(resolved);
  await f.flush();
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(resolved).not.toHaveBeenCalled();
  f.wake();
  await f.flush();
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(resolved).not.toHaveBeenCalled();
  f.read.mockResolvedValue('ready');
  f.wake();
  await expect(f.result).resolves.toBe(true);
  expect(f.off).toHaveBeenCalledTimes(1);
  expect(f.offApp).toHaveBeenCalledTimes(1);
});

test.each(['retire', 'away', 'replace'] as const)(
  'rejects a late ready result after %s',
  async interruption => {
    const f = sceneHarness();
    let answer!: (value: unknown) => void;
    f.read.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          answer = resolve;
        }),
    );
    await f.flush();
    f[interruption]();
    answer('ready');
    await expect(f.result).resolves.toBe(false);
    expect(f.off).toHaveBeenCalledTimes(1);
    expect(f.offApp).toHaveBeenCalledTimes(1);
  },
);

test('takes a wake that raced with the initial check only as a new check', async () => {
  const f = sceneHarness();
  let answer!: (value: unknown) => void;
  f.read.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        answer = resolve;
      }),
  );
  await f.flush();
  f.wake();
  f.read.mockResolvedValue('ready');
  answer('pending');
  await expect(f.result).resolves.toBe(true);
  expect(f.read).toHaveBeenCalledTimes(2);
});
