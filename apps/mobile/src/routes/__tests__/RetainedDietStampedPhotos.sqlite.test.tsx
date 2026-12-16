import type { MealPhotoStampResult } from '../../diet/mealPhotoNative';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('the admitted Diet card keeps its exact stamped image while covered, but not after a real photo removal', async () => {
  const f = await createHarness(true);
  const measure = mockMeasureInWindow(callback => callback(20, 100, 300, 225));
  const stamped = 'file:///synthetic/ready-stamped.jpg';
  const ensure = jest.mocked(f.native.ensureStampedPhotos);
  ensure.mockResolvedValue({ [f.photo.id]: { status: 'ready', stamped } });
  const view = await render(f.root('diet'));
  const mealId = 'meal-' + f.photo.id;
  const wire = () => JSON.stringify(view.toJSON());
  try {
    await screen.findByTestId('diet-meal-card-' + mealId);
    await waitFor(() => expect(f.files).toHaveBeenCalledWith(f.photoIds));
    await fireEvent(screen.getByTestId('diet-meal-stamp-viewport'), 'layout', {
      nativeEvent: { layout: { x: 20, y: 100, width: 300, height: 225 } },
    });
    await waitFor(() => expect(wire()).toContain(stamped));
    const counts = [
      f.days.mock.calls.length,
      f.files.mock.calls.length,
      ensure.mock.calls.length,
    ];
    const skeletons = () =>
      screen.queryAllByTestId('diet-meal-photo-skeleton', {
        includeHiddenElements: true,
      }).length;
    const originalSkeletons = skeletons();
    const check = () => {
      expect(wire().includes(stamped)).toBe(true);
      expect(skeletons()).toBe(originalSkeletons);
      expect([
        f.days.mock.calls.length,
        f.files.mock.calls.length,
        ensure.mock.calls.length,
      ]).toEqual(counts);
    };
    for (const step of [
      'inactive',
      'background',
      'lock',
      'active',
      'unlock',
    ] as const) {
      await act(async () => {
        if (step === 'lock' || step === 'unlock') f[step]();
        else f.phase(step);
      });
      check();
    }
    await act(async () => {
      await f.repository.removePhoto(mealId, f.photo.id);
      f.session.changed();
    });
    await waitFor(() =>
      expect(JSON.stringify(view.toJSON())).not.toContain(stamped),
    );
  } finally {
    await view.unmount();
    measure.mockRestore();
    f.close();
  }
});

test('a stamp completion batched with background never becomes newly visible', async () => {
  const f = await createHarness(true);
  const measure = mockMeasureInWindow(callback => callback(20, 100, 300, 225));
  const ensure = jest.mocked(f.native.ensureStampedPhotos);
  let finish!: (value: Record<string, MealPhotoStampResult>) => void;
  const held = new Promise<Record<string, MealPhotoStampResult>>(resolve => {
    finish = resolve;
  });
  ensure.mockImplementationOnce(() => held);
  const view = await render(f.root('diet'));
  const late = 'file:///synthetic/late.jpg';
  try {
    await screen.findByTestId('diet-meal-card-meal-' + f.photo.id);
    await fireEvent(screen.getByTestId('diet-meal-stamp-viewport'), 'layout', {
      nativeEvent: { layout: { x: 20, y: 100, width: 300, height: 225 } },
    });
    await waitFor(() => expect(ensure).toHaveBeenCalledTimes(1));
    await act(async () => {
      finish({ [f.photo.id]: { status: 'ready', stamped: late } });
      await held;
      await Promise.resolve();
      expect(JSON.stringify(view.toJSON()).includes(late)).toBe(false);
      f.phase('background');
    });
    expect(JSON.stringify(view.toJSON()).includes(late)).toBe(false);
    expect(ensure).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    measure.mockRestore();
    f.close();
  }
});
