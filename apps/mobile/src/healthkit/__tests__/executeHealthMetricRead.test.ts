import { executeHealthMetricRead } from '../executeHealthMetricRead';

const budget = { setupMs: 15, transportMs: 35 };

function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => {
    resolve = finish;
  });
  return { promise, resolve };
}

describe('shared health read deadlines', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('retires silent setup without publishing a late result or offering retry', async () => {
    const owner = new AbortController();
    const read = held<number>();
    let admit!: () => void;
    const publish = jest.fn();
    const result = executeHealthMetricRead(
      owner,
      ready => {
        admit = ready;
        return read.promise;
      },
      budget,
    ).then(value => {
      if (value !== undefined) publish(value);
      return value;
    });
    jest.advanceTimersByTime(14);
    expect(owner.signal.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    expect(owner.signal.aborted).toBe(true);
    await expect(result).resolves.toBeUndefined();
    admit();
    read.resolve(42);
    await Promise.resolve();
    expect(publish).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('starts one independent transport tail on admission; later admissions cannot extend it', async () => {
    const owner = new AbortController();
    const read = held<number>();
    let admit!: () => void;
    const result = executeHealthMetricRead(
      owner,
      ready => {
        admit = ready;
        return read.promise;
      },
      budget,
    );
    jest.advanceTimersByTime(14);
    admit();
    jest.advanceTimersByTime(34);
    admit();
    expect(owner.signal.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    expect(owner.signal.aborted).toBe(true);
    await expect(result).resolves.toBeUndefined();
    read.resolve(42);
    await expect(result).resolves.toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('honors owner retirement without cancelling an unrelated peer', async () => {
    const owner = new AbortController();
    const peer = new AbortController();
    const old = held<number>();
    const current = held<number>();
    const result = executeHealthMetricRead(owner, () => old.promise, budget);
    const peerResult = executeHealthMetricRead(peer, () => current.promise);
    owner.abort();
    await expect(result).resolves.toBeUndefined();
    expect(peer.signal.aborted).toBe(false);
    old.resolve(20);
    current.resolve(70);
    await expect(result).resolves.toBeUndefined();
    await expect(peerResult).resolves.toBe(70);
    expect(jest.getTimerCount()).toBe(0);
  });
});
