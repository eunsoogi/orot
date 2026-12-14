import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import type { SavedHealthPattern } from '../savedHealthPattern';
import { decodeSavedHealthPattern } from '../savedHealthPattern';
const result: SavedHealthPattern = {
  version: 1,
  planId: 'same_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed',
  window: {
    fromInclusive: '2026-09-01T00:00:00Z',
    toExclusive: '2026-09-29T00:00:00Z',
    timeZone: 'UTC',
  },
  status: 'ready',
  presentation: 'difference-first',
  outcomeDifference: 20,
  worthwhileDifference: 5,
  exposureSplit: 70,
  lower: { mean: 120, count: 4 },
  upper: { mean: 140, count: 4 },
};
test('stock protected completion saves and reopens the typed comparison without source reads or a new run', async () => {
  const f = await setup(':memory:');
  try {
    await f.save('pattern', {
      healthPattern: result,
      sources: [f.personal],
      citations: [f.personal.reference],
    });
    await f.save('legacy');
    const views = await f.display(['pattern', 'legacy']);
    expect(views[0]).toMatchObject({
      status: 'complete',
      healthPattern: result,
      savedCitations: [{ kind: 'personal_record', ordinal: 0 }],
    });
    expect(views[1]).toMatchObject({ status: 'complete' });
    expect(views[1]).not.toHaveProperty('healthPattern');
    expect(
      await f.storage.readSessionPresentationMany('foreign', 0, ['pattern']),
    ).toEqual([null]);
    expect(
      f.sql.every(statement => !statement.includes('health_observations')),
    ).toBe(true);
    expect(
      await f.storage.readSelectedArchivedCitation(
        'selected',
        0,
        'pattern',
        String(views[0]?.createdAt),
        0,
      ),
    ).toBeTruthy();
    await expect(
      f.save('mismatched', {
        healthPattern: { ...result, outcomeDifference: 23 },
        sources: [f.personal],
        citations: [f.personal.reference],
      }),
    ).rejects.toThrow('cannot be saved');
    expect((await f.display(['mismatched']))[0]).toBeNull();
  } finally {
    f.close();
  }
});
test('future, mixed or fabricated saved comparison fields fail closed', () => {
  expect(decodeSavedHealthPattern({ ...result, version: 2 })).toBeUndefined();
  expect(
    decodeSavedHealthPattern({
      ...result,
      presentation: 'no-meaningful-difference',
    }),
  ).toBeUndefined();
  expect(
    decodeSavedHealthPattern({ ...result, outcomeDifference: 23 }),
  ).toBeUndefined();
  expect(
    decodeSavedHealthPattern({
      ...result,
      lower: { ...result.lower, extra: true },
    }),
  ).toBeUndefined();
});
