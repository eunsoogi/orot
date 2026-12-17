import { DeviceEventEmitter } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { mealPhotoStampRequest } from '../../diet/mealPhotoStamps';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const layout = {
  nativeEvent: { layout: { x: 20, y: 100, width: 300, height: 225 } },
};

const stampFile = (id: string) => `file:///synthetic/${id}-stamped.jpg`;

async function measureCard() {
  await fireEvent(
    screen.getByTestId('diet-meal-stamp-viewport'),
    'layout',
    layout,
  );
  await fireEvent(
    screen.getByTestId('diet-meal-card-photo-area', {
      includeHiddenElements: true,
    }),
    'layout',
    layout,
  );
}

const nativeAsset = (id: string) =>
  screen
    .queryAllByTestId('diet-meal-photo-card-asset', {
      includeHiddenElements: true,
    })
    .find(node => node.props.request?.id === id);

test('the admitted Diet card keeps its exact stamped image while covered, but not after a real photo removal', async () => {
  const f = await createHarness(true);
  const measure = mockMeasureInWindow(callback => callback(20, 100, 300, 225));
  const prepare = jest.mocked(f.native.prepareCardStamps!);
  prepare.mockImplementation(async (requests, batch) => {
    for (const request of requests) {
      DeviceEventEmitter.emit('MealPhotoCardStamp', {
        batch,
        id: request.id,
        result: { status: 'ready', stamped: stampFile(request.id) },
      });
    }
  });
  const view = await render(f.root('diet'));
  const mealId = 'meal-' + f.photo.id;
  try {
    const stored = (await f.repository.readMeal(mealId))!;
    const initial = mealPhotoStampRequest(stored.photos[0]!, stored.meal)!;
    const surviving = mealPhotoStampRequest(stored.photos[1]!, stored.meal)!;
    await screen.findByTestId('diet-meal-card-' + mealId);
    await waitFor(() => expect(f.files).toHaveBeenCalledWith(f.photoIds));
    await measureCard();
    await waitFor(() =>
      expect(nativeAsset(initial.id)?.props.request).toEqual({
        id: initial.id,
        stamp: initial.key,
        scope: expect.any(String),
        decodePolicy: 'measured',
      }),
    );
    expect(prepare).toHaveBeenCalledWith([initial], expect.any(String));
    const asset = nativeAsset(initial.id)!;
    expect(JSON.stringify(view.toJSON())).not.toContain(stampFile(initial.id));
    const scope = asset.props.request.scope;
    expect(scope).not.toBe('');
    await fireEvent(asset, 'decodeReady');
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
      expect(nativeAsset(initial.id)?.props.request).toEqual(
        expect.objectContaining({ id: initial.id, stamp: initial.key, scope }),
      );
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
      expect(nativeAsset(initial.id)).toBeUndefined();
      expect(nativeAsset(surviving.id)?.props.request).toEqual(
        expect.objectContaining({ id: surviving.id, stamp: surviving.key }),
      );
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
  prepare.mockImplementationOnce(async (requests, batch) => {
    await held;
    for (const request of requests) {
      DeviceEventEmitter.emit('MealPhotoCardStamp', {
        batch,
        id: request.id,
        result: { status: 'ready', stamped: stampFile(request.id) },
      });
    }
  });
  const view = await render(f.root('diet'));
  try {
    const id = f.photo.id;
    await screen.findByTestId('diet-meal-card-meal-' + id);
    await measureCard();
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    expect(prepare.mock.calls[0]?.[0].map(request => request.id)).toEqual([id]);
    expect(nativeAsset(id)).toBeUndefined();
    await act(async () => {
      finish();
      await held;
      await Promise.resolve();
      expect(nativeAsset(id)).toBeUndefined();
      f.phase('background');
    });
    expect(nativeAsset(id)).toBeUndefined();
    expect(JSON.stringify(view.toJSON())).not.toContain(stampFile(id));
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    measure.mockRestore();
    f.close();
  }
});
