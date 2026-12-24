import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, screen, waitFor } from '@testing-library/react-native';
import { readMeal } from '@orot/storage';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';
import { mealPhotoAdapters } from '../testSupport/mealPhotoAdapters';

/** An answer may take as long as it needs: only the person, the model or a real failure
 * ends the search, and the screen says the same thing while it waits. */
const MINUTE = 60_000;
let f: Awaited<ReturnType<typeof mealMenuPauseFixture>>;
beforeEach(async () => {
  f = await mealMenuPauseFixture();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  f.end();
});

const pass = (minutes: number) =>
  act(() => jest.advanceTimersByTimeAsync(minutes * MINUTE));
const shown = () =>
  screen.getAllByText(/./).map(node => node.children.join(''));

test.each(Object.keys(mealPhotoAdapters))(
  '%s: answers that take ten minutes each are all used, also across a departure and a lock',
  async name => {
    const adapter = mealPhotoAdapters[name]!(
      () => new Promise(resolve => setTimeout(resolve, 10 * MINUTE)),
    );
    const { ports, input, sent } = await f.agreedModel(adapter);
    await f.open(ports, input);
    await waitFor(() => expect(sent()).toEqual([[0, 1, 2]]));
    const waiting = shown();
    await pass(2);
    for (const how of ['inactive', 'background', 'lock'] as const) {
      await f.leave(how);
      expect(shown()).toEqual(waiting);
      await pass(2);
      await f.comeBack();
      f.expectOpen();
      expect(shown()).toEqual(waiting);
    }
    await pass(1.9);
    f.expectOpen();
    expect(shown()).toEqual(waiting);
    expect(sent()).toHaveLength(1);

    await pass(10);
    expect(sent()).toEqual([
      [0, 1, 2],
      [3, 4, 5],
    ]);
    f.expectOpen();
    await pass(21);
    expect(sent()).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
    expect(f.actions.onBack).toHaveBeenCalledTimes(1);
    expect(f.session.getState().menuResult).toMatchObject({ usedCount: 7 });
    expect((await f.names()).length).toBeGreaterThan(0);
    expect((await readMeal(f.database, 'meal'))!.menuRecognition).toMatchObject(
      { status: 'complete' },
    );
  },
);
