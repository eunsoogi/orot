import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, waitFor } from '@testing-library/react-native';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import {
  mealMenuPauseFixture,
  numbers,
} from '../testSupport/mealMenuPauseFixture';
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
  const ports = createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: f.setting,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => model.current,
    subscribeModel: () => () => undefined,
  });
  const gate = await ports.check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  await ports.agree(gate.input);
  if (!automatic) await ports.decline();
  const prepare = f.photoSource.cleanPhotos.getMockImplementation()!;
  let release: () => void = () => undefined;
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (f.photoSource.cleanPhotos.mock.calls.length === 2)
      await new Promise<void>(resolve => (release = resolve));
    return prepare(ids);
  });
  await f.open(ports, gate.input);
  await waitFor(() =>
    expect(f.photoSource.cleanPhotos).toHaveBeenCalledTimes(2),
  );
  await f.leave('background');
  // Let the prepared photos reach the send step before anything is asserted.
  await act(async () => {
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  const sent = () =>
    adapter.submitted().map(request => numbers(request.photos));
  return { ports, model, sent };
}

describe.each(Object.keys(mealPhotoAdapters))('%s', name => {
  test('goes on with the remaining photos after the return', async () => {
    const { sent } = await pausedBeforeSecond(mealPhotoAdapters[name]!());
    expect(sent()).toEqual([[0, 1, 2]]);
    f.expectOpen();
    await f.comeBack();
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  });

  test.each(['setting', 'consent', 'model'] as const)(
    'sends nothing when the %s changed meanwhile',
    async change => {
      const { ports, model, sent } = await pausedBeforeSecond(
        mealPhotoAdapters[name]!(),
      );
      if (change === 'setting') await ports.decline();
      else if (change === 'consent') await f.receipts.clear();
      else model.current = false;
      await f.comeBack();
      await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
      expect(sent()).toEqual([[0, 1, 2]]);
      expect(f.session.getState().menuResult).toMatchObject({ usedCount: 3 });
      expect((await f.names()).length).toBeGreaterThan(0);
    },
  );
});

test('the detail button also goes on when the setting was off from the start', async () => {
  const { sent } = await pausedBeforeSecond(
    Object.values(mealPhotoAdapters)[0]!(),
    false,
  );
  await f.comeBack();
  await waitFor(() => expect(sent()).toHaveLength(3));
});
