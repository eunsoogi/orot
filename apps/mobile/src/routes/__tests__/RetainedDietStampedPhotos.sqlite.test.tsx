import { DeviceEventEmitter } from 'react-native';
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
  const survivingStamp = 'file:///synthetic/surviving-stamped.jpg';
  const prepare = jest.mocked(f.native.prepareCardStamps!);
  prepare.mockImplementation(async (requests, batch) => {
    for (const request of requests) {
      DeviceEventEmitter.emit('MealPhotoCardStamp', {
        batch,
        id: request.id,
        result: {
          status: 'ready',
          stamped: request.id === f.photo.id ? stamped : survivingStamp,
        },
      });
    }
  });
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
      prepare.mock.calls.length,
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
        prepare.mock.calls.length,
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
    await waitFor(() => {
      expect(wire()).not.toContain(stamped);
      expect(wire()).toContain(survivingStamp);
    });
  } finally {
    await view.unmount();
    measure.mockRestore();
    f.close();
  }
});

test('a stamp completion batched with background never becomes newly visible', async () => {
  const f = await createHarness(true);
  const measure = mockMeasureInWindow(callback => callback(20, 100, 300, 225));
  const prepare = jest.mocked(f.native.prepareCardStamps!);
  let finish!: () => void;
  const held = new Promise<void>(resolve => {
    finish = resolve;
  });
  const late = 'file:///synthetic/late.jpg';
  prepare.mockImplementationOnce(async (requests, batch) => {
    await held;
    for (const request of requests) {
      DeviceEventEmitter.emit('MealPhotoCardStamp', {
        batch,
        id: request.id,
        result: { status: 'ready', stamped: late },
      });
    }
  });
  const view = await render(f.root('diet'));
  try {
    await screen.findByTestId('diet-meal-card-meal-' + f.photo.id);
    await fireEvent(screen.getByTestId('diet-meal-stamp-viewport'), 'layout', {
      nativeEvent: { layout: { x: 20, y: 100, width: 300, height: 225 } },
    });
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    await act(async () => {
      finish();
      await held;
      await Promise.resolve();
      expect(JSON.stringify(view.toJSON()).includes(late)).toBe(false);
      f.phase('background');
    });
    expect(JSON.stringify(view.toJSON()).includes(late)).toBe(false);
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    measure.mockRestore();
    f.close();
  }
});
