import { now } from '../testSupport/persistenceFixtures';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { createOverviewVisitPeriodEmptyProof } from '../overviewVisitPeriodEmptyProof';

test('one exact local scope confirms all completed SQLite topics, but no insertion ABA, delayed owner or unregistered reader can reuse it', async () => {
  jest.useFakeTimers({ now: new Date(now) });
  const f = await visitHealthFixture('sleep');
  const signal = new AbortController();
  try {
    const proof = createOverviewVisitPeriodEmptyProof(f.read);
    expect(await proof(signal.signal)).toBeUndefined();
    await f.records.delete('health_observation', f.observation.id);
    const stable = await proof(signal.signal);
    expect(await stable?.()).toBe(true);
    await f.records.put('health_observation', f.observation);
    await f.records.delete('health_observation', f.observation.id);
    expect(await stable?.()).toBe(false);

    const live = await proof(signal.signal);
    expect(await live?.()).toBe(true);
    signal.abort();
    expect(await live?.()).toBe(false);
    expect(await proof(signal.signal)).toBeUndefined();

    const unregistered = jest.fn(f.read);
    expect(
      await createOverviewVisitPeriodEmptyProof(unregistered)(
        new AbortController().signal,
      ),
    ).toBeUndefined();
    expect(unregistered).not.toHaveBeenCalled();
  } finally {
    f.close();
    jest.useRealTimers();
  }
});
