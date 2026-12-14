import { NativeModules } from 'react-native';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { fingerprint } from '../evidenceUtils';
import {
  asOf,
  cap,
  data,
  expectedRevision,
} from '../testSupport/overviewMetricParityFixtures';

const prior = NativeModules.OrotConsentFingerprint;
beforeEach(() => {
  NativeModules.OrotConsentFingerprint = {
    sha256: async text => createHash('sha256').update(text).digest('hex'),
  };
});
afterEach(() => {
  NativeModules.OrotConsentFingerprint = prior;
});

const modules = {
  SleepEpisode: [
    require('../overviewSleepEpisodeFact'),
    require('../overviewSleepEpisodeEvidence'),
  ],
  WorkoutDuration: [
    require('../overviewWorkoutDurationFact'),
    require('../overviewWorkoutDurationEvidence'),
  ],
  BodyMass: [
    require('../overviewBodyMassFact'),
    require('../overviewBodyMassEvidence'),
  ],
  HeartRate: [
    require('../overviewHeartRateFact'),
    require('../overviewHeartRateEvidence'),
  ],
  StepChange: [
    require('../overviewStepChangeFact'),
    require('../overviewStepChangeEvidence'),
  ],
};

test.each(Object.keys(modules))(
  '%s retains exactly the existing protected fact and evidence',
  async n => {
    const [F, E] = modules[n];
    const prep = F['prepareOverview' + n + 'Fact'],
      res = F['restoreOverview' + n + 'Fact'],
      decode = F['decodeOverview' + n + 'Receipt'];
    const register = E['registerOverview' + n + 'Evidence'],
      restore = E['restoreOverview' + n + 'Evidence'],
      valid = E['validOverview' + n + 'Source'];
    let source = JSON.parse(JSON.stringify(data[n])),
      allowed = true,
      witness = 0,
      readEvents = 0;
    const c = new AbortController();
    const owner = {
      current() {
        return allowed;
      },
      async protectedDataAvailable() {
        return ++witness > 0;
      },
    };
    const input = {
      asOf,
      signal: c.signal,
      owner,
      async read() {
        ++readEvents;
        return source;
      },
    };
    const initial = await prep(input);
    assert(initial, n + ' missing valid projection');
    assert.deepStrictEqual(initial.fact, data[n].fact);
    const receipt = initial.retained;
    assert(Object.isFrozen(receipt));
    assert.equal(decode({ ...receipt, unexpected: true }), undefined);
    assert.equal(decode({ ...receipt, revision: 'sha256:bad' }), undefined);
    assert.equal(
      decode({ ...receipt, asOf: '2026-02-15T00:00:00Z' }),
      undefined,
    );
    assert.equal(
      await res(receipt, { ...input, now: () => asOf.getTime() - 1 }),
      undefined,
    );
    assert.deepStrictEqual(
      (await res(receipt, { ...input, now: () => asOf.getTime() })).retained,
      receipt,
    );
    let registered;
    const registry = {
      add(entry) {
        registered = entry;
        return { reference: entry.reference, content: entry.content };
      },
    };
    const card = register(registry, initial);
    const deps = initial.observations.map(r => ({
      kind: r.kind,
      id: r.record.id,
      revision: fingerprint(r.record),
    }));
    const saved = { reference: card.reference, records: deps };
    assert(valid(saved));
    assert(
      !valid({
        ...saved,
        reference: { ...saved.reference, unit: 'unrelated' },
      }),
    );
    if (n !== 'BodyMass')
      assert(!valid({ ...saved, records: [deps[0], deps[0]] }));
    const records = Array.from({ length: cap[n] }, (_, i) => ({
      ...deps[0],
      id: 'r' + i,
    }));
    assert(valid({ ...saved, records }));
    assert(
      !valid({
        ...saved,
        records: [...records, { ...deps[0], id: 'overflow' }],
      }),
    );
    const result = await registered.readSource(c.signal);
    assert.equal(result.status, 'available');
    assert.deepStrictEqual(
      (
        await restore(
          { ...saved, records: [...deps].reverse() },
          registry,
          async () => initial,
          c.signal,
        )
      ).reference,
      saved.reference,
    );
    assert.equal(
      await restore(
        { ...saved, records: deps.map(x => ({ ...x, revision: 'different' })) },
        registry,
        async () => initial,
        c.signal,
      ),
      undefined,
    );
    const previousRead = readEvents;
    assert.equal(await prep({ ...input, asOf: new Date(NaN) }), undefined);
    assert.equal(previousRead, readEvents);
    const badCtl = new AbortController();
    badCtl.abort();
    assert.equal(await prep({ ...input, signal: badCtl.signal }), undefined);
    const preMissing = readEvents;
    const stock = source;
    source = undefined;
    assert.equal(await prep(input), undefined);
    assert.equal(readEvents, preMissing + 1);
    source = stock;
    let gates = 0;
    assert.equal(
      await prep({
        ...input,
        owner: {
          current: () => true,
          protectedDataAvailable: async () => ++gates < 3,
        },
      }),
      undefined,
    );
    assert.equal(gates, 3);
    if (n === 'StepChange') {
      const w = source.source.period.window.toExclusive;
      source.source.period.window.toExclusive =
        source.source.period.days[0].toExclusive;
      let cut = 0;
      assert.equal(
        await prep({
          ...input,
          owner: {
            current: () => true,
            protectedDataAvailable: async () => {
              cut++;
              return true;
            },
          },
        }),
        undefined,
      );
      assert.equal(cut, 1);
      source.source.period.window.toExclusive = w;
    }
    source.fact = { ...source.fact, changed: true };
    assert.equal(await initial.revalidate(c.signal), false);
    delete source.fact.changed;
    assert.equal(await initial.revalidate(c.signal), false);
    allowed = false;
    assert.equal(await prep(input), undefined);
    expect(receipt.revision).toBe(expectedRevision[n]);
  },
);
