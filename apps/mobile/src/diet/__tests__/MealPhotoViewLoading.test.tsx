import { act, render, screen, within } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  MealPhotoView,
  useMealPhotoFiles,
  type MealPhotoDisplayStamp,
} from '../MealPhotoView';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

const files = {
  thumbnail: 'file:///synthetic-clean.jpg',
  display: 'file:///synthetic-display.jpg',
};
const frame = { aspectRatio: 4 / 3, borderRadius: 12 };

function photo(stamp: MealPhotoDisplayStamp, reduceMotion = false) {
  return (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <MealPhotoView
        files={files}
        stamp={stamp}
        style={frame}
        testID="meal-photo"
      />
    </NavigationMotionContext.Provider>
  );
}

afterEach(() => jest.restoreAllMocks());

test('pulses a decoration in the unchanged frame without loading clean pixels', async () => {
  const start = jest.fn();
  const stop = jest.fn();
  const loop = jest.spyOn(Animated, 'loop').mockImplementation(() => ({
    start,
    stop,
    reset: jest.fn(),
  }));
  const result = await render(photo({ status: 'preparing' }));
  const pending = screen.getByRole('progressbar', {
    name: '사진을 불러오는 중이에요.',
  });
  expect(pending).toBeBusy();
  expect(StyleSheet.flatten(pending.props.style)).toMatchObject(frame);
  expect(screen.queryByText('시각 표시 준비 중')).toBeNull();
  expect(JSON.stringify(result.toJSON())).not.toContain('file:///');
  expect(start).toHaveBeenCalledTimes(1);

  await result.rerender(
    photo({ status: 'ready', stamped: 'file:///synthetic-stamped.jpg' }),
  );
  expect(stop).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('progressbar')).toBeNull();
  const [image] = screen.getByTestId('meal-photo').children;
  if (!image || typeof image === 'string') throw new Error('Expected photo');
  expect(image?.props.source).toEqual({
    uri: 'file:///synthetic-stamped.jpg',
    cache: 'reload',
  });

  await result.rerender(photo({ status: 'preparing' }, true));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(
    within(screen.getByTestId('meal-photo')).getByTestId(
      'diet-meal-photo-skeleton',
      { includeHiddenElements: true },
    ),
  ).toBeTruthy();
  expect(loop).toHaveBeenCalledTimes(1);
  await result.rerender(photo({ status: 'failed' }, true));
  expect(
    screen.getByText('시각이 표시된 사진을 불러오지 못했어요.'),
  ).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await result.rerender(photo({ status: 'missing' }, true));
  expect(screen.getByText('사진을 찾을 수 없어요.')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test.each(['before', 'after'])(
  'a protected meal photo loads once when the old denial arrives %s unlock',
  async order => {
    const fixture = await dietScreenFixture();
    const app = captureDisplayTransitions();
    let deny!: () => void;
    const available = jest
      .fn(async () => true)
      .mockReturnValueOnce(
        new Promise<boolean>(resolve => {
          deny = () => resolve(false);
        }),
      );
    const scene = installOverviewNativeSceneFixture({
      protectedDataAvailable: available,
    });
    const lookup = jest
      .spyOn(fixture.repository, 'photoFiles')
      .mockResolvedValue({ photo: files });
    function Host() {
      const found = useMealPhotoFiles(fixture.repository, ['photo']);
      return <MealPhotoView testID="meal" files={found ? found.photo : null} />;
    }

    try {
      app.lock(); // The reader mounts after the last loss notification.
      const view = await render(<Host />);
      expect(available).toHaveBeenCalledTimes(1);
      expect(lookup).not.toHaveBeenCalled();
      if (order === 'before') await act(deny);
      expect(lookup).not.toHaveBeenCalled();
      await act(() => app.unlock());
      if (order === 'after') await act(deny);
      expect(available).toHaveBeenCalledTimes(2);
      expect(lookup).toHaveBeenCalledWith(['photo']);
      const image = screen.getByTestId('meal-image');
      expect(image.props.source).toEqual({ uri: files.thumbnail });
      await exerciseDisplayTransitions(app, () => {
        expect(screen.getByTestId('meal-image')).toBe(image);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(available).toHaveBeenCalledTimes(2);
      });
      await view.unmount();
    } finally {
      scene.restore();
      app.restore();
      fixture.close();
    }
  },
);
