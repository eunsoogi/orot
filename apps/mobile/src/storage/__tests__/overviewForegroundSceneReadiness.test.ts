import { bindOverviewForegroundStamp } from '../overviewForegroundContinuityStamp';

const lock = '01010101-0101-0101-0101-010101010101';
const window = '02020202-0202-0202-0202-020202020202';
const replacement = '03030303-0303-0303-0303-030303030303';

test.each(['same', 'lock', 'window', 'writer', 'abort', 'denied'] as const)(
  'an unsettled native scene is not a chart denial or admission: %s',
  async outcome => {
    let value: { lock: string; window: string; active: number } | null = {
      lock,
      window,
      active: 1,
    };
    const sample = jest.fn(async () => value);
    let release!: (ready: boolean) => void;
    const pending = new Promise<boolean>(resolve => {
      release = resolve;
    });
    const ready = jest.fn(
      async (_signal: AbortSignal, current: () => boolean) => {
        const result = await pending;
        return result && current();
      },
    );
    const owner = new AbortController();
    let writer = true;
    const witness = bindOverviewForegroundStamp(
      { overviewChartForegroundStamp: sample },
      () => writer,
      ready,
    );
    if (!witness) throw Error('Missing fixture witness');
    expect(sample).toHaveBeenCalledTimes(1);

    // At RN-active the installed bridge would sample a temporarily nil UIKit
    // scene. Keep pending distinct from a negative proof and do not resample.
    value = null;
    let result: boolean | undefined;
    const resumed = witness
      .afterForeground(() => true, owner.signal)
      .then(verdict => (result = verdict));
    await Promise.resolve();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(sample).toHaveBeenCalledTimes(1);
    expect(result).toBeUndefined();

    if (outcome === 'abort') {
      owner.abort();
      expect(await resumed).toBe(false);
      release(true);
      await Promise.resolve();
      expect(sample).toHaveBeenCalledTimes(1);
      return;
    }
    if (outcome === 'writer') writer = false;
    value = {
      lock: outcome === 'lock' ? replacement : lock,
      window: outcome === 'window' ? replacement : window,
      active: 2,
    };
    release(outcome !== 'denied');
    expect(await resumed).toBe(outcome === 'same');
    expect(sample).toHaveBeenCalledTimes(
      outcome === 'writer' || outcome === 'denied' ? 1 : 2,
    );
  },
);

test('terminal scene denial does not await an unresolved original sample', async () => {
  const sample = jest.fn(() => new Promise<unknown>(() => undefined));
  const witness = bindOverviewForegroundStamp(
    { overviewChartForegroundStamp: sample },
    () => true,
    async () => false,
  );
  expect(
    await witness?.afterForeground(() => true, new AbortController().signal),
  ).toBe(false);
  expect(sample).toHaveBeenCalledTimes(1);
});

test('reuse within an attempt cannot authorize a repeated native epoch on the next attempt', async () => {
  let active = 1;
  const witness = bindOverviewForegroundStamp(
    { overviewChartForegroundStamp: async () => ({ lock, window, active }) },
    () => true,
    async (_signal, current) => current(),
  );
  if (!witness) throw Error('Missing fixture witness');
  const first = new AbortController();
  active = 2;
  expect(await witness.afterForeground(() => true, first.signal)).toBe(true);
  // The live workout rechecks the same activity before final publication.
  expect(await witness.afterForeground(() => true, first.signal)).toBe(true);
  first.abort();
  const second = new AbortController();
  expect(await witness.afterForeground(() => true, second.signal)).toBe(false);
  active = 3;
  expect(await witness.afterForeground(() => true, second.signal)).toBe(true);
  expect(await witness.afterForeground(() => true, second.signal)).toBe(true);
});

test('another away phase cancels an already sampled but undelivered native stamp', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let active = 1;
  const witness = bindOverviewForegroundStamp(
    {
      async overviewChartForegroundStamp() {
        const captured = { lock, window, active };
        if (captured.active === 2) {
          entered.resolve();
          await release.promise;
        }
        return captured;
      },
    },
    () => true,
    async (_signal, current) => current(),
  );
  if (!witness) throw Error('Missing fixture witness');
  const old = new AbortController();
  active = 2;
  const first = witness.afterForeground(() => true, old.signal);
  await entered.promise;
  old.abort();
  expect(await first).toBe(false);
  active = 3;
  const current = new AbortController();
  expect(await witness.afterForeground(() => true, current.signal)).toBe(true);
  release.resolve();
  await release.promise;
  expect(await witness.afterForeground(() => true, current.signal)).toBe(true);
});
