import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  fixture,
  check,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import type { SqlExecutor } from '@orot/storage';
import type { ScopedMutationRule } from '../../../storage/scopedRecordMutationWitness';
import { seedPatternNight } from '../../../aiFeatures/integration/testSupport/selectedPatternMeals';
import { readPatternScopedQuantity } from '../readPatternScopedQuantity';
import { readHealthPatternStepMembership } from '../healthPatternStepAggregate';
import { readHealthPatternSleepNights } from '../healthPatternSleepAggregate';
import { healthContextDays } from '../window';
import {
  beginPatternMembership,
  patternScopedSelection,
  type PatternMembershipKind,
} from '../scopedPatternMembership';
import {
  prepareScopedPatternMarkers,
  armPatternRuleTest,
} from '../testSupport/scopedPatternRuleTestFixture';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-05T00:00:00Z',
  timeZone: 'UTC',
};
const days = healthContextDays(window);
const signal = new AbortController().signal;
const at = '2035-01-02T12:00:00Z';
const selectors = [
  { concept: 'body_mass', unit: 'kg', capture: true },
  { concept: 'blood pressure systolic', unit: 'mmHg', capture: true },
  { concept: 'blood pressure diastolic', unit: 'mmHg' },
] as const;

async function scopeRules(
  database: Parameters<typeof armPatternRuleTest>[0],
  kind: PatternMembershipKind,
  read: (tx: SqlExecutor) => Promise<unknown>,
) {
  let rules: readonly ScopedMutationRule[] | undefined;
  await database.transaction(async tx => {
    const scope = beginPatternMembership(
      tx,
      signal,
      patternScopedSelection(kind, window, [kind]),
    );
    await read(tx);
    rules = scope?.rules();
    scope?.dispose();
  });
  if (!rules) throw Error('Missing actual stock family descriptor.');
  return armPatternRuleTest(database, rules);
}
const quantity = (id: string, concept: string, unit: string, when: string) => ({
  ...healthObservation(id, concept, when),
  ingestedAt: when,
  value: { kind: 'quantity' as const, unit, amount: 72 },
});
const step = (id: string, from: string, to: string) => {
  const r = healthObservation(
    id,
    'step_count',
    from,
    'healthkit',
    'imported',
    to,
  );
  return {
    ...r,
    ingestedAt: to,
    provenance: {
      ...r.provenance,
      source: { ...r.provenance.source!, productType: 'Synthetic Phone' },
    },
    value: { kind: 'quantity' as const, unit: 'count', amount: 100 },
  };
};

test.each([
  'hidden BP ABA',
  'quantity before boundary ABA',
  'identical in-scope upsert',
] as const)('actual stock quantity scope %s', async mode => {
  const f = await fixture();
  try {
    await prepareScopedPatternMarkers(f.database);
    const mass = quantity('mass', 'body_mass', 'kg', at);
    const high = quantity('high', 'blood pressure systolic', 'mmHg', at);
    const low = quantity('hidden-low', 'blood pressure diastolic', 'mmHg', at);
    for (const row of [mass, high, low])
      await f.repository.put('health_observation', row);
    const read = (tx: SqlExecutor) =>
      readPatternScopedQuantity(
        tx,
        days,
        signal,
        'pattern-point-measurements',
        undefined,
        false,
        undefined,
        undefined,
        selectors,
      );
    const first = await read(f.database);
    expect(
      first.series.find(item => item.concept === 'blood pressure diastolic')
        ?.days[0]?.selectedSingleRecord,
    ).toBeUndefined();
    const a = await scopeRules(f.database, 'quantity', read);
    if (mode === 'hidden BP ABA') {
      await f.repository.put('health_observation', {
        ...low,
        ingestedAt: '2035-01-02T12:01:00Z',
      });
      await f.repository.put('health_observation', low);
    } else if (mode === 'identical in-scope upsert') {
      const sql = 'SELECT * FROM health_observations WHERE id=?';
      const before = await f.database.execute(sql, [low.id]);
      await f.repository.put('health_observation', low);
      expect((await f.database.execute(sql, [low.id])).rows).toEqual(
        before.rows,
      );
    } else {
      const outside = quantity(
        'outside-precise',
        'body_mass',
        'kg',
        '2034-12-31T23:59:59.999999Z',
      );
      await f.repository.put('health_observation', outside);
      await f.repository.delete('health_observation', outside.id);
    }
    expect(await read(f.database)).toEqual(first);
    expect(await check(a, f.database)).toBe(
      mode === 'hidden BP ABA' ? 'changed' : 'current',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test.each(['step prior crossing ABA', 'step wholly outside ABA'] as const)(
  'actual stock step interval dependency %s',
  async mode => {
    const f = await fixture();
    try {
      await prepareScopedPatternMarkers(f.database);
      for (const row of [
        step('step-first', '2035-01-01T08:00:00Z', '2035-01-01T08:30:00Z'),
        step('step-second', '2035-01-02T08:00:00Z', '2035-01-02T08:30:00Z'),
      ])
        await f.repository.put('health_observation', row);
      const read = (tx: SqlExecutor) =>
        readHealthPatternStepMembership(tx, days);
      const first = await read(f.database);
      expect(first.size).toBe(2);
      const a = await scopeRules(f.database, 'steps', read);
      const prior = step(
        'prior-packet',
        '2034-12-31T23:50:00Z',
        mode === 'step prior crossing ABA'
          ? '2035-01-01T08:10:00Z'
          : '2034-12-31T23:55:00Z',
      );
      await f.repository.put('health_observation', prior);
      expect((await read(f.database)).size).toBe(
        mode === 'step prior crossing ABA' ? 1 : 2,
      );
      await f.repository.delete('health_observation', prior.id);
      expect(await read(f.database)).toEqual(first);
      expect(await check(a, f.database)).toBe(
        mode === 'step prior crossing ABA' ? 'changed' : 'current',
      );
      await a.witness.dispose();
    } finally {
      f.close();
    }
  },
);

test.each([
  'sleep conflict ABA',
  'sleep disconnected conflict ABA',
  'sleep shoulder ABA',
] as const)('actual stock sleep envelope dependency %s', async mode => {
  const f = await fixture();
  try {
    await prepareScopedPatternMarkers(f.database);
    await seedPatternNight(
      f.repository,
      'main-night',
      '2035-01-01T22:00:00Z',
      '2035-01-02T06:00:00Z',
    );
    const read = (tx: SqlExecutor) =>
      readHealthPatternSleepNights(tx, days, window);
    const first = await read(f.database);
    expect(first.sleepEpisodes.length).toBeGreaterThan(0);
    const a = await scopeRules(f.database, 'sleep', read);
    const [from, to, stage] =
      mode === 'sleep conflict ABA'
        ? ['2035-01-02T01:00:00Z', '2035-01-02T01:30:00Z', 'awake']
        : mode === 'sleep disconnected conflict ABA'
          ? ['2035-01-02T12:00:00Z', '2035-01-02T12:30:00Z', 'awake']
          : ['2034-12-31T23:50:00Z', '2035-01-01T00:15:00Z', '3'];
    await seedPatternNight(f.repository, 'temporary', from!, to!, [stage!]);
    if (mode === 'sleep disconnected conflict ABA')
      expect(await read(f.database)).toEqual(first);
    await f.repository.delete('health_observation', 'temporary-0');
    expect(await read(f.database)).toEqual(first);
    expect(await check(a, f.database)).toBe(
      mode === 'sleep disconnected conflict ABA' ? 'current' : 'changed',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
