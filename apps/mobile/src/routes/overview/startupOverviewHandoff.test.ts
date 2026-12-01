import {
  createStartupOverviewHandoff,
  readStartupOrCanonicalOverview,
} from './startupOverviewHandoff';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import { gate } from './testSupport/overviewReadOnlySnapshotFixture';

const snapshot = {} as SelectedOverviewSnapshot;
const loan = {
  snapshot,
  confirm: async () => true,
  current: () => true,
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 0, 15, 12));
});

afterEach(() => jest.useRealTimers());

test('a pending read transfers its exact instant once, without starting another read', async () => {
  const slot = createStartupOverviewHandoff();
  const pending = gate();
  const prepared = jest.fn(async () => {
    await pending.reached;
    return loan;
  });
  slot.prepare(prepared);
  const startupTime = new Date();
  await Promise.resolve();
  expect(prepared).toHaveBeenCalledTimes(1);

  jest.advanceTimersByTime(2000);
  const consumer = new AbortController();
  const warm = slot.take(consumer.signal, () => true, jest.fn());
  expect(warm?.now).toEqual(startupTime);
  expect(slot.take(consumer.signal, () => true, jest.fn())).toBeUndefined();
  slot.expireUnclaimed();
  const render = jest.fn();
  const ordinary = jest.fn();
  const result = readStartupOrCanonicalOverview(
    warm,
    ordinary,
    startupTime,
    consumer.signal,
    render,
  );
  expect(render).not.toHaveBeenCalled();
  pending.release();
  await expect(result).resolves.toBe('published');
  expect(render).toHaveBeenCalledWith(snapshot);
  expect(ordinary).not.toHaveBeenCalled();
});

test('an aborted warm read requests a fresh generation without waiting for native drain', async () => {
  const local = createStartupOverviewHandoff();
  const controller = new AbortController();
  let retire!: () => void;
  local.prepare(async (_, warmer) => {
    retire = () => warmer.abort();
    return new Promise(() => {});
  });
  const restart = jest.fn();
  const warm = local.take(controller.signal, () => true, restart);
  const ordinary = jest.fn(async () => 'unavailable' as const);
  const render = jest.fn();
  const result = readStartupOrCanonicalOverview(
    warm,
    ordinary,
    new Date(),
    controller.signal,
    render,
  );
  await Promise.resolve();
  retire();
  await expect(result).resolves.toBe('discarded');
  expect(restart).toHaveBeenCalledTimes(1);
  expect(ordinary).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
});

test('window drift after claim requests a new generation rather than passing the stale clock to fallback', async () => {
  const slot = createStartupOverviewHandoff();
  slot.prepare(async () => loan);
  const refresh = jest.fn();
  const owner = new AbortController();
  const warm = slot.take(owner.signal, () => true, refresh);
  jest.setSystemTime(new Date(2026, 0, 16, 0, 2));
  const render = jest.fn();
  const ordinary = jest.fn();
  await expect(
    readStartupOrCanonicalOverview(
      warm,
      ordinary,
      new Date(),
      owner.signal,
      render,
    ),
  ).resolves.toBe('discarded');
  expect(refresh).toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
  expect(ordinary).not.toHaveBeenCalled();
});

test('no first focused mount means the startup value expires', async () => {
  const slot = createStartupOverviewHandoff();
  const prepare = jest.fn(async () => loan);
  slot.prepare(prepare);
  await Promise.resolve();
  slot.expireUnclaimed();
  expect(
    slot.take(new AbortController().signal, () => true, jest.fn()),
  ).toBeUndefined();
});

test('an adopted chart forwards only its existing continuity witness after the loan is confirmed', async () => {
  const slot = createStartupOverviewHandoff();
  const continuity = jest.fn(async () => true);
  const receipt = gate();
  slot.prepare(async () => ({
    ...loan,
    continuity,
    confirm: async () => {
      await receipt.reached;
      return true;
    },
  }));
  const owner = new AbortController();
  const warm = slot.take(owner.signal, () => true, jest.fn());
  const paint = jest.fn();
  const result = warm?.publish(paint);
  expect(paint).not.toHaveBeenCalled();
  receipt.release();
  await expect(result).resolves.toBe(true);
  expect(paint).toHaveBeenCalledWith(snapshot, continuity);
  expect(continuity).not.toHaveBeenCalled();
});
