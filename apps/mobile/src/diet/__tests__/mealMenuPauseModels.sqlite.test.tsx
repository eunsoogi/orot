import '../../../test-support/mocks/navigationLeaveRegistration';
import { waitFor } from '@testing-library/react-native';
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
async function pausedBeforeSecond(
  adapter: MealPhotoAdapter,
  trigger: 'registration' | 'manual',
) {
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
  const prepare = f.photoSource.cleanPhotos.getMockImplementation()!;
  let release: () => void = () => undefined;
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (f.photoSource.cleanPhotos.mock.calls.length === 2)
      await new Promise<void>(resolve => (release = resolve));
    return prepare(ids);
  });
  await f.open(ports, gate.input, trigger);
  await waitFor(() =>
    expect(f.photoSource.cleanPhotos).toHaveBeenCalledTimes(2),
  );
  await f.leave('background');
  release();
  const sent = () =>
    adapter.submitted().map(request => numbers(request.photos));
  return { ports, model, sent };
}

describe.each(Object.keys(mealPhotoAdapters))('%s', name => {
  test('goes on with the remaining photos after the return', async () => {
    const { sent } = await pausedBeforeSecond(
      mealPhotoAdapters[name]!(),
      'registration',
    );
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
        'registration',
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

test('the detail button does not depend on the automatic setting', async () => {
  const { ports, sent } = await pausedBeforeSecond(
    Object.values(mealPhotoAdapters)[0]!(),
    'manual',
  );
  await ports.decline();
  await f.comeBack();
  await waitFor(() => expect(sent()).toHaveLength(3));
});
