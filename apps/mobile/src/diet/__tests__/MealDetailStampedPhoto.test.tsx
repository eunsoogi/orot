import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { mealIdsFor } from '../dietRegistration';
import type { DietRepository } from '../dietRepository';
import { mealDetailFrameRatio } from '../MealDetailPhotos';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative, type MealPhotoStampResult } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

/** Synthetic meal only: ids, hashes and times are made up for tests. */
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let photoId: string;
let mealId: string;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const photo = preparedPhoto('a');
  photoId = photo.id;
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  mealId = `meal-${photo.id}`;
  fixture.session.update({ openMealId: mealId });
});

afterEach(() => fixture.close());

async function renderDetail(repository: DietRepository) {
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId(`diet-meal-photo-${photoId}-display`);
}

/** ActivityIndicator renders as its own host type in the test renderer. */
const spinners = () =>
  JSON.stringify(screen.toJSON()).match(/"type":"ActivityIndicator"/g) ?? [];

const stamped = () => withMealPhotoStamps(fixture.repository, fixture.native);

test('without stamped copies the clean photo shows the on-screen time, uncropped', async () => {
  await renderDetail(fixture.repository);
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-stamped`)).toBeNull();
  const display = screen.getByTestId(`diet-meal-photo-${photoId}-display`);
  const [image] = display.children as { props: { resizeMode?: string } }[];
  expect(image?.props.resizeMode).toBe('contain');
  expect(
    screen.getByTestId('diet-meal-photo-pager').props.accessibilityHint,
  ).toBeUndefined();
});

test('a loaded stamped copy replaces the capsule in one step and adds the hint', async () => {
  await renderDetail(stamped());
  const image = await screen.findByTestId(`diet-meal-photo-${photoId}-stamped`);
  expect(image.props.source).toEqual({
    uri: `file:///s/${photoId}`,
    cache: 'reload',
  });
  expect(image.props.resizeMode).toBe('contain');
  // Loading invisibly: the capsule still carries the time.
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
  expect(image.props.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ opacity: 0 })]),
  );
  await act(async () => fireEvent(image, 'load'));
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-time`)).toBeNull();
  expect(
    screen.getByTestId(`diet-meal-photo-${photoId}-stamped`).props.style,
  ).toEqual(expect.arrayContaining([false]));
  expect(
    screen.getByTestId('diet-meal-photo-pager').props.accessibilityHint,
  ).toBe('식사 시각이 새겨진 사진이에요.');
});

test('a stamped copy that cannot be made or loaded keeps the clean photo and capsule', async () => {
  jest.mocked(fixture.native.ensureStampedPhotos).mockResolvedValueOnce({
    [photoId]: { status: 'failed', reason: 'failed' },
  } as Record<string, MealPhotoStampResult>);
  await renderDetail(stamped());
  await waitFor(() =>
    expect(fixture.native.ensureStampedPhotos).toHaveBeenCalled(),
  );
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-stamped`)).toBeNull();
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
  await act(async () => fixture.session.changed());
  const image = await screen.findByTestId(`diet-meal-photo-${photoId}-stamped`);
  await act(async () => fireEvent(image, 'error'));
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-stamped`)).toBeNull();
});

test('after a time change the old stamped copy is hidden until the new one loads', async () => {
  const repository = stamped();
  await renderDetail(repository);
  const first = await screen.findByTestId(`diet-meal-photo-${photoId}-stamped`);
  await act(async () => fireEvent(first, 'load'));
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-time`)).toBeNull();
  const stored = (await repository.readMeal(mealId))!;
  await act(async () => {
    await repository.updateMeal({
      ...stored.meal,
      occurredAt: '2026-12-07T00:10:00.000Z',
      timeSource: 'manual',
    });
    fixture.session.changed();
  });
  await waitFor(() =>
    expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy(),
  );
  const second = await screen.findByTestId(
    `diet-meal-photo-${photoId}-stamped`,
  );
  expect(second.props.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ opacity: 0 })]),
  );
});

test('slow stamping shows the quiet preparing line below the photos', async () => {
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockReturnValueOnce(new Promise(() => undefined));
  await renderDetail(stamped());
  expect(screen.queryByTestId('diet-meal-stamp-preparing')).toBeNull();
  expect(
    await screen.findByTestId('diet-meal-stamp-preparing'),
  ).toHaveTextContent('시각 표시 준비 중');
  expect(spinners()).toHaveLength(1);
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
});

test('with Reduce Motion the preparing line is still text without a spinner', async () => {
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockReturnValue(new Promise(() => undefined));
  await render(
    <NavigationMotionContext.Provider value>
      <DietProviders repository={stamped()} session={fixture.session}>
        <MealDetailRoute actions={fixture.actions} />
      </DietProviders>
    </NavigationMotionContext.Provider>,
  );
  expect(
    await screen.findByTestId('diet-meal-stamp-preparing'),
  ).toHaveTextContent('시각 표시 준비 중');
  expect(spinners()).toHaveLength(0);
});

test('a display copy that cannot be decoded drops the capsule', async () => {
  jest.mocked(fixture.native.ensureStampedPhotos).mockResolvedValueOnce({
    [photoId]: { status: 'failed', reason: 'failed' },
  } as Record<string, MealPhotoStampResult>);
  await renderDetail(stamped());
  expect(screen.getByTestId(`diet-meal-photo-${photoId}-time`)).toBeTruthy();
  const display = screen.getByTestId(`diet-meal-photo-${photoId}-display`);
  const [image] = display.children as Parameters<typeof fireEvent>[0][];
  await act(async () => fireEvent(image!, 'error'));
  expect(screen.getByText('사진을 찾을 수 없어요.')).toBeTruthy();
  expect(screen.queryByTestId(`diet-meal-photo-${photoId}-time`)).toBeNull();
});

test('the detail frame follows the first photo between 3:4 and 4:3', () => {
  expect(mealDetailFrameRatio({ width: 1536, height: 2048 })).toBe(3 / 4);
  expect(mealDetailFrameRatio({ width: 1152, height: 2048 })).toBe(3 / 4);
  expect(mealDetailFrameRatio({ width: 2048, height: 2048 })).toBe(1);
  expect(mealDetailFrameRatio({ width: 2048, height: 682 })).toBe(4 / 3);
  expect(mealDetailFrameRatio(undefined)).toBe(4 / 3);
});
