import { readHealthQuantityContext } from '../quantityQuery';
import { readScopedQuantityMembers } from '../readScopedQuantityMembers';
import { readPatternScopedQuantity } from '../readPatternScopedQuantity';
import { patternScopedSelection } from '../scopedPatternMembership';
import { sameScopedEvidence } from '../scopedEvidenceProof';
import { healthContextDays } from '../window';
import { quantityFixture, timeZone } from '../testSupport/quantityDayFixture';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { seedSelectedPatternObservations } from '../../../aiFeatures/integration/testSupport/selectedHealthPatternTurnFixture';
import { readProtectedPatternSnapshot } from '../../../aiFeatures/integration/protectedPatternReadSnapshot';

test('the existing stored-day facts and raw member proof agree with the actual raw quantities', async () => {
  const f = await quantityFixture();
  const signal = new AbortController().signal;
  const days = healthContextDays({
    fromInclusive: '2026-03-02T05:00:00Z',
    toExclusive: '2026-03-15T04:00:00Z',
    timeZone,
  });
  try {
    const read = async () => {
      const result: unknown[] = [];
      await f.database.transaction(async tx => {
        for (const family of ['measurements', 'activity'] as const) {
          const aggregate = await readHealthQuantityContext(
            tx,
            days,
            signal,
            family,
            undefined,
            false,
            undefined,
            { timeZone },
          );
          const membership = await readScopedQuantityMembers(tx, {
            days,
            family,
            signal,
            groupKey: family,
          });
          expect(membership?.complete).toBe(true);
          expect(membership!.members.length).toBeGreaterThan(0);
          expect(membership!.members.length).toBe(
            aggregate.series
              .flatMap(series => series.days)
              .reduce((sum, day) => sum + day.samples, 0),
          );
          const raw = await readHealthQuantityContext(tx, days, signal, family);
          expect(raw).toEqual(aggregate);
          result.push({ aggregate, membership });
        }
      });
      return result;
    };
    const original = await read();
    expect(await f.fill()).toEqual({ storedDays: 19, batches: 2 });
    expect(await read()).toEqual(original);
  } finally {
    f.close();
  }
});

test('the stock selected quantity scope retains hidden pairing rows without making them citations', async () => {
  const f = openFinalSaveSqlite(true);
  const signal = new AbortController().signal;
  try {
    const repository = await seedSelectedPatternObservations(f.database, 14);
    await initializeMemoryOnlyTempStore(f.database);
    const window = {
      fromInclusive: '2035-01-01T00:00:00Z',
      toExclusive: '2035-01-15T00:00:00Z',
      timeZone: 'UTC',
    };
    const days = healthContextDays(window);
    const selectors = [
      { concept: 'body_mass', unit: 'kg', capture: true },
      { concept: 'blood pressure systolic', unit: 'mmHg', capture: true },
      { concept: 'blood pressure diastolic', unit: 'mmHg' },
    ] as const;
    const read = async () => {
      const result = await readProtectedPatternSnapshot(
        f.database,
        { isCurrent: () => true, protectedDataAvailable: async () => true },
        { signal, isCurrent: () => true },
        async tx =>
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
          ),
        patternScopedSelection('synthetic-pair', window, ['quantity']),
      );
      if (result.status !== 'ready' || !result.membership)
        throw Error('Missing actual scoped member proof.');
      expect(
        result.value.series
          .find(series => series.concept === 'blood pressure diastolic')
          ?.days.every(day => !day.selectedSingleRecord),
      ).toBe(true);
      return result.membership;
    };
    const original = await read();
    const mass = (await repository.get('health_observation', 'weight-1'))!;
    await repository.put('health_observation', {
      ...mass,
      id: 'unrelated-outside',
      effectiveAt: '2034-12-01T12:00:00Z',
      recordedAt: '2034-12-01T12:00:00Z',
      ingestedAt: '2034-12-01T12:00:00Z',
    });
    expect(sameScopedEvidence(original, await read())).toBe(true);
    const companion = (await repository.get(
      'health_observation',
      'diastolic-1',
    ))!;
    await repository.put('health_observation', {
      ...companion,
      ingestedAt: '2035-01-01T12:01:00Z',
    });
    // The pairing value/time stays the same, but the exact companion changed.
    expect(sameScopedEvidence(original, await read())).toBe(false);
  } finally {
    f.close();
  }
});
