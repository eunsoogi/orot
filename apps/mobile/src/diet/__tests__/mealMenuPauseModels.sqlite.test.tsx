import '../../../test-support/mocks/navigationLeaveRegistration';
import { rowsOf } from '../../../test-support/rowsOf';
import { act, waitFor } from '@testing-library/react-native';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';
import {
  mealPhotoAdapters,
  type MealPhotoAdapter,
} from '../testSupport/mealPhotoAdapters';

/** The same pause and the same checks on return for every photo model. */
let f: Awaited<ReturnType<typeof mealMenuPauseFixture>>;
beforeEach(async () => {
  f = await mealMenuPauseFixture();
});
afterEach(() => f.end());

/** Leaves the app while the photos of the second request are being prepared. */
async function pausedBeforeSecond(adapter: MealPhotoAdapter, automatic = true) {
  const model = { current: true };
  const { ports, input, sent } = await f.agreedModel(
    adapter,
    () => model.current,
  );
  if (!automatic) await ports.setAutomatic(false);
  const prepare = f.photoSource.cleanPhotos.getMockImplementation()!;
  let release: () => void = () => undefined;
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (f.photoSource.cleanPhotos.mock.calls.length === 2)
      await new Promise<void>(resolve => (release = resolve));
    return prepare(ids);
  });
  await f.open(ports, input);
  await waitFor(() =>
    expect(f.photoSource.cleanPhotos).toHaveBeenCalledTimes(2),
  );
  await f.leave('background');
  // Let the prepared photos reach the send step before anything is asserted.
  await act(async () => {
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  return { ports, model, sent };
}

const names = Object.keys(mealPhotoAdapters);
describe.each(names)('%s', name => {
  test('goes on with the remaining photos after the return', async () => {
    const { sent } = await pausedBeforeSecond(mealPhotoAdapters[name]!());
    expect(sent()).toEqual([[0, 1, 2]]);
    f.expectOpen();
    await f.comeBack();
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  });

  // Photos that stay on the device have no consent to withdraw.
  const remote = names.filter(one => !/on-device/.test(one));
  test.each([
    ...rowsOf(names, name, ['setting', 'model'] as const),
    ...(remote.includes(name) ? (['consent'] as const) : []),
  ])('sends nothing when the %s changed meanwhile', async change => {
    const { ports, model, sent } = await pausedBeforeSecond(
      mealPhotoAdapters[name]!(),
    );
    if (change === 'setting') await ports.setAutomatic(false);
    else if (change === 'consent') await f.receipts.clear();
    else model.current = false;
    await f.comeBack();
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([[0, 1, 2]]);
    expect(f.session.getState().menuResult).toMatchObject({ usedCount: 3 });
    expect((await f.names()).length).toBeGreaterThan(0);
  });
});

test('the detail button also goes on when the setting was off from the start', async () => {
  const { sent } = await pausedBeforeSecond(
    Object.values(mealPhotoAdapters)[0]!(),
    false,
  );
  await f.comeBack();
  await waitFor(() => expect(sent()).toHaveLength(3));
});
