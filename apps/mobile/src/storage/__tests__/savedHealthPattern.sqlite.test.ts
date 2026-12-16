import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern as result } from '../testSupport/savedHealthPatternFixture';
import { recordedSleepPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  decodeSavedHealthPattern,
  validSavedHealthPatternArtifact,
} from '../savedHealthPattern';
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

test('a saved observed average cannot acquire comparison groups, unbounded nights or unsupported fields', () => {
  const pattern = {
    version: 2,
    planId: recordedSleepPlan.id,
    window: result.window,
    presentation: 'observed-average',
    status: 'ready',
    observed: { mean: 25_200, count: 2 },
  };
  expect(decodeSavedHealthPattern(pattern)).toEqual(pattern);
  for (const invalid of [
    { ...pattern, version: 1 },
    { ...pattern, status: 'no-meaningful-difference' },
    { ...pattern, planId: result.planId },
    { ...pattern, presentation: 'difference-first' },
    { ...pattern, lower: result.lower },
    { ...pattern, outcomeDifference: 0 },
    { ...pattern, observed: { mean: 25_200, count: 28 } },
    { ...pattern, observed: { mean: 0, count: 2 } },
    { ...pattern, observed: { mean: Number.MAX_VALUE, count: 2 } },
    { ...result, planId: recordedSleepPlan.id },
  ])
    expect(decodeSavedHealthPattern(invalid)).toBeUndefined();
  expect(
    validSavedHealthPatternArtifact({
      status: 'complete',
      sources: [{}],
      citations: [{}],
      healthPattern: pattern,
    }),
  ).toBe(false);
});
