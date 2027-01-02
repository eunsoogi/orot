import { act } from '@testing-library/react-native';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import type { setup } from './overviewWorkoutCardHarness';

/** The owned native transaction bypasses the outer JS facade's execute spy.
 * Observe the exact fixture SQL submissions, including native-owned reads. */
export async function setupObservedWorkoutAnswer(prepare: typeof setup) {
  const queue = openOpSqliteFileQueue();
  const lane = await prepare(queue);
  const statements = jest.fn();
  queue.observeSubmit(statements);
  return { ...lane, statements };
}

type Answer = typeof import('../overviewWorkoutAnswer');

const running = new Set<Promise<unknown>>();
const late: { hold?: Promise<void>; release?: () => void } = {};

/** Pass-through answer module that knows its unfinished checks. While a case
 * holds them, a released check first stores the answer: that is the order in
 * which the check before the charts won, so the next one finds the answer
 * unchanged and compares the workouts again. */
export function trackedWorkoutAnswer() {
  const actual = jest.requireActual<Answer>('../overviewWorkoutAnswer');
  const settle: Answer['settleWorkoutAnswer'] = async (
    database,
    answered,
    current,
  ) => {
    if (late.hold) {
      await late.hold;
      await actual.settleWorkoutAnswer(database, answered, () => true);
    }
    return actual.settleWorkoutAnswer(database, answered, current);
  };
  return {
    ...actual,
    settleWorkoutAnswer: (...args: Parameters<typeof settle>) => {
      const check = settle(...args);
      running.add(check);
      const done = () => running.delete(check);
      check.then(done, done);
      return check;
    },
  };
}

/** Hold every check of the stored answer until `findStored` or `release`. */
export function hold() {
  late.hold = new Promise<void>(resolve => {
    late.release = resolve;
  });
}

/** Let the held checks run, and hold none of the later ones. */
export function release() {
  late.release?.();
  delete late.hold;
  delete late.release;
}

/** The workout row is painted before its answer is stored, and once the charts
 * are ready that answer is checked again. Those reads belong to the first
 * display: wait for their end before counting what a later event reads. */
export async function findStored(statements: { mock: { calls: unknown[][] } }) {
  const painted = statements.mock.calls.length;
  const held = late.hold !== undefined;
  // The check starts in an effect of the commit that painted the last row.
  await act(async () => {});
  release();
  while (running.size)
    await act(async () => {
      await Promise.allSettled(running);
    });
  // A held check has read the workouts here and not after the next event.
  if (held)
    expect(
      statements.mock.calls.slice(painted).map(call => call[1]),
    ).toContainEqual(expect.arrayContaining(['workouts', 65]));
}
