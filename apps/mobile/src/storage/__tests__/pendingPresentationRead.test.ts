import { act } from '@testing-library/react-native';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { pendingPresentationRead } from '../pendingPresentationRead';

let native: ReturnType<typeof installOverviewNativeSceneFixture>;
let app: ReturnType<typeof captureDisplayTransitions>;
const available = jest.fn<Promise<boolean>, []>();

beforeEach(() => {
  app = captureDisplayTransitions();
  available.mockReset().mockResolvedValue(true);
  native = installOverviewNativeSceneFixture({
    protectedDataAvailable: available,
  });
});
afterEach(() => {
  app.restore();
  native.restore();
});

test('a mounted file reader waits for proof, rejects a stale unlock and never restarts once settled', async () => {
  const read = jest.fn(async (_signal: AbortSignal) => {});
  const failure = jest.fn();
  available.mockResolvedValueOnce(false);
  const dispose = pendingPresentationRead(read, failure, true);
  await act(async () => {});
  expect(read).not.toHaveBeenCalled();
  let finish!: (value: boolean) => void;
  available.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  await act(async () => {
    app.unlock();
    app.lock();
    finish(true);
  });
  expect(read).not.toHaveBeenCalled();
  await act(async () => {
    app.move('inactive');
    app.unlock();
  });
  expect(read).not.toHaveBeenCalled();
  await act(async () => app.move('active'));
  await exerciseDisplayTransitions(app, () => {
    expect(read).toHaveBeenCalledTimes(1);
    expect(available).toHaveBeenCalledTimes(3);
    expect(failure).not.toHaveBeenCalled();
  });
  dispose();
});

test('a paused initial read can finish after its replacement without publishing an error', async () => {
  let reject!: (error: Error) => void;
  const read = jest
    .fn(async (_signal: AbortSignal) => {})
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
  const failure = jest.fn();
  const dispose = pendingPresentationRead(read, failure);
  await act(async () => {
    app.move('inactive');
    app.move('background');
    app.lock();
    app.move('active');
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0].aborted).toBe(true);
  await act(async () => app.unlock());
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => reject(new Error('superseded')));
  expect(failure).not.toHaveBeenCalled();
  dispose();
});

test('unmount and a real foreground error are terminal', async () => {
  const failure = jest.fn();
  const read = jest.fn(async () => {
    throw new Error('missing');
  });
  app.move('background');
  pendingPresentationRead(read, failure)();
  await act(async () => app.move('active'));
  expect(read).not.toHaveBeenCalled();
  const dispose = pendingPresentationRead(read, failure);
  await act(async () => {});
  await exerciseDisplayTransitions(app, () => {
    expect(read).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledTimes(1);
  });
  dispose();
});

test('a late positive answer cannot authorize a newer attempt or an unmounted reader', async () => {
  let stale!: (value: boolean) => void;
  let current!: (value: boolean) => void;
  available
    .mockReturnValueOnce(
      new Promise(resolve => {
        stale = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise(resolve => {
        current = resolve;
      }),
    );
  const read = jest.fn(async () => {});
  const failed = jest.fn();
  const dispose = pendingPresentationRead(read, failed, true);
  await act(() => app.unlock());
  expect(available).toHaveBeenCalledTimes(2);
  await act(() => stale(true));
  expect(read).not.toHaveBeenCalled();
  dispose();
  await act(() => current(true));
  expect(read).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

test('an availability notification leaves an admitted file read running', async () => {
  let resolve!: () => void;
  const read = jest.fn(
    (_signal: AbortSignal) =>
      new Promise<void>(done => {
        resolve = done;
      }),
  );
  const failed = jest.fn();
  const dispose = pendingPresentationRead(read, failed, true);
  await act(async () => {});
  await act(() => app.unlock());
  expect(available).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0].aborted).toBe(false);
  await act(resolve);
  expect(failed).not.toHaveBeenCalled();
  dispose();
});
