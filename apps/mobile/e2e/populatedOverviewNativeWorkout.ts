import { readWorkoutPeriodHeartRate } from '../src/healthkit/workoutPeriodNativeRead';

export async function readPopulatedOverviewWorkout(
  settings: Readonly<Record<string, unknown>> | undefined,
  now: Date,
) {
  const id = settings?.OROT_TEST_OVERVIEW_WORKOUT_ID;
  const startDate = settings?.OROT_TEST_OVERVIEW_WORKOUT_START;
  const endDate = settings?.OROT_TEST_OVERVIEW_WORKOUT_END;
  const sourceIdentifier = settings?.OROT_TEST_OVERVIEW_WORKOUT_SOURCE;
  if (
    [id, startDate, endDate, sourceIdentifier].every(
      value => value === undefined,
    )
  )
    return undefined;
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    typeof startDate !== 'string' ||
    typeof endDate !== 'string' ||
    typeof sourceIdentifier !== 'string' ||
    !sourceIdentifier.trim() ||
    !(
      Date.parse(startDate) < Date.parse(endDate) &&
      Date.parse(endDate) <= now.getTime()
    )
  )
    throw new Error('Incomplete native workout fixture.');
  const start = new Date(startDate).toISOString();
  const end = new Date(endDate).toISOString();
  // The existing native period reader compares UUID, both instants and the
  // original source bundle before it reads associated heart-rate samples.
  const result = await readWorkoutPeriodHeartRate(
    { fromInclusive: start, toExclusive: end },
    [{ id, start, end, sourceBundle: sourceIdentifier }],
    new AbortController().signal,
    { requireVisiblePeriodMatch: true },
  );
  if (result.status !== 'available')
    throw new Error('Native associated workout does not match the seed.');
  return { id, sourceIdentifier, startDate: start, endDate: end };
}
