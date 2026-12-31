import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  fixture,
  check,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import type { ScopedMutationRule } from '../../../storage/scopedRecordMutationWitness';
import { readHealthPatternWorkoutDays } from '../healthPatternWorkoutAggregate';
import { healthContextDays } from '../window';
import {
  beginPatternMembership,
  patternScopedSelection,
} from '../scopedPatternMembership';
import {
  prepareScopedPatternMarkers,
  armPatternRuleTest,
} from '../testSupport/scopedPatternRuleTestFixture';

const uuid = 'a5abd998-9bf8-474a-9580-47b9e1121837';
const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-05T00:00:00Z',
  timeZone: 'UTC',
};
const days = healthContextDays(window);
function workout(id: string, sourceId: string, from: string, through: string) {
  const base = healthObservation(
    id,
    'workout_duration',
    from,
    'healthkit',
    'imported',
    through,
  );
  return {
    ...base,
    ingestedAt: through,
    provenance: {
      ...base.provenance,
      sourceRecordIds: [sourceId],
      source: { ...base.provenance.source!, productType: 'Synthetic Watch' },
    },
    workout: { activityName: 'running', activityType: 37 },
    value: { amount: 20, unit: 'min', kind: 'quantity' as const },
  };
}

test.each([
  'hidden alias metadata',
  'hidden alias value ABA',
  'hidden canonical metadata',
  'hidden canonical value ABA',
  'hidden canonical stale ABA',
] as const)('actual stock alias dependency %s', async mode => {
  const f = await fixture();
  try {
    await prepareScopedPatternMarkers(f.database);
    const canonical = workout(
      'healthkit:workouts:' + uuid,
      uuid,
      '2035-01-02T12:00:00Z',
      '2035-01-02T12:30:00Z',
    );
    const alias = { ...canonical, id: 'legacy-alias' };
    await f.repository.put('health_observation', canonical);
    await f.repository.put('health_observation', alias);
    await f.repository.put(
      'health_observation',
      workout(
        'later',
        'independent',
        '2035-01-02T14:00:00Z',
        '2035-01-02T14:30:00Z',
      ),
    );
    if (mode.startsWith('hidden canonical'))
      await f.database.execute(
        'INSERT INTO source_deletion_tombstones VALUES (?)',
        [canonical.id],
      );
    const first = await readHealthPatternWorkoutDays(f.database, days);
    expect(first.get('2035-01-02')?.sessions).toBe(
      mode.startsWith('hidden canonical') ? 1 : 2,
    );
    let rules: readonly ScopedMutationRule[] | undefined;
    await f.database.transaction(async tx => {
      const scope = beginPatternMembership(
        tx,
        new AbortController().signal,
        patternScopedSelection('workout', window, ['workout']),
      );
      expect(await readHealthPatternWorkoutDays(tx, days)).toEqual(first);
      rules = scope?.rules();
      scope?.dispose();
    });
    if (!rules) throw Error('Missing actual workout descriptor.');
    const a = await armPatternRuleTest(f.database, rules);
    const target = mode.startsWith('hidden canonical') ? canonical : alias;
    if (mode.endsWith('metadata')) {
      await f.repository.put('health_observation', {
        ...target,
        ingestedAt: '2035-01-02T12:31:00Z',
      });
      expect(await readHealthPatternWorkoutDays(f.database, days)).toEqual(
        first,
      );
    } else if (mode.endsWith('value ABA')) {
      await f.repository.put('health_observation', {
        ...target,
        value: { ...target.value, amount: 21 },
      });
      expect(await readHealthPatternWorkoutDays(f.database, days)).not.toEqual(
        first,
      );
      await f.repository.put('health_observation', target);
    } else {
      await f.database.execute(
        'INSERT INTO transcript_artifact_staleness VALUES (?,?,?,?,?,?)',
        [
          'synthetic-transcript',
          'health_observation',
          canonical.id,
          'v1',
          'v2',
          '2035-01-03',
        ],
      );
      expect(
        (await readHealthPatternWorkoutDays(f.database, days)).get('2035-01-02')
          ?.sessions,
      ).toBe(2);
      await f.database.execute(
        'DELETE FROM transcript_artifact_staleness WHERE artifact_id=?',
        [canonical.id],
      );
    }
    expect(await readHealthPatternWorkoutDays(f.database, days)).toEqual(first);
    expect(await check(a, f.database)).toBe(
      mode.endsWith('metadata') ? 'current' : 'changed',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
