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
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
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

const stamped = () => withMealPhotoStamps(fixture.repository, fixture.native);
const open = () =>
  fireEvent.press(screen.getByTestId(`diet-meal-photo-open-${photoId}`));
const viewerImage = 'diet-meal-photo-viewer-image';

test('shows the same selected current stamp in the cover and expanded viewer', async () => {
  await renderDetail(stamped());
  const display = screen.getByTestId(`diet-meal-photo-${photoId}-display`);
  await waitFor(() => {
    const [image] = display.children as {
      props: { resizeMode?: string; source?: unknown };
    }[];
    expect(image?.props.resizeMode).toBe('cover');
    expect(image?.props.source).toMatchObject({
      uri: `file:///s/${photoId}`,
      cache: 'reload',
    });
  });
  expect(screen.getByTestId('diet-meal-remove-photo')).toBeEnabled();
  await open();
  const viewer = await screen.findByTestId(viewerImage);
  expect(viewer).toHaveProp('resizeMode', 'cover');
  expect(viewer.props.source).toMatchObject({ uri: `file:///s/${photoId}` });
  await fireEvent.press(screen.getByTestId('diet-meal-photo-viewer-close'));
  expect(screen.queryByTestId(viewerImage)).toBeNull();
  expect((await fixture.repository.readMeal(mealId))?.photos).toHaveLength(1);
});

test('does not fall back to unmarked pixels after a stamped viewer decode error', async () => {
  await renderDetail(stamped());
  await waitFor(() =>
    expect(screen.getByTestId(`diet-meal-photo-open-${photoId}`)).toHaveProp(
      'accessibilityRole',
      'button',
    ),
  );
  await open();
  await fireEvent(await screen.findByTestId(viewerImage), 'error');
  expect(screen.queryByTestId(viewerImage)).toBeNull();
});

test('a known time with a failed stamp does not expose the clean image', async () => {
  jest.mocked(fixture.native.ensureStampedPhotos).mockResolvedValueOnce({
    [photoId]: { status: 'failed', reason: 'failed' },
  } as Record<string, MealPhotoStampResult>);
  await renderDetail(stamped());
  await screen.findByText('시각이 표시된 사진을 불러오지 못했어요.');
  const unavailable = screen.getByTestId(`diet-meal-photo-open-${photoId}`);
  expect(unavailable.props.accessibilityLabel).toContain(
    '시각이 표시된 사진을 불러오지 못했어요.',
  );
  expect(unavailable.props.accessibilityActions).toBeUndefined();
  await open();
  expect(screen.queryByTestId(viewerImage)).toBeNull();
});

test('editing the meal time refreshes the viewer stamp without changing original photo metadata', async () => {
  const repository = stamped();
  await renderDetail(repository);
  await waitFor(() =>
    expect(screen.getByTestId(`diet-meal-photo-open-${photoId}`)).toHaveProp(
      'accessibilityRole',
      'button',
    ),
  );
  const original = jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mock.calls.at(-1)?.[0];
  expect(original).toHaveLength(1);
  const image = screen.getByTestId(`diet-meal-photo-${photoId}-display`)
    .children[0];
  if (!image || typeof image === 'string')
    throw new Error('Expected stamped cover image');
  await fireEvent(image, 'error');
  await screen.findByText('시각이 표시된 사진을 불러오지 못했어요.');
  const stored = (await repository.readMeal(mealId))!;
  await act(async () => {
    await repository.updateMeal({
      ...stored.meal,
      occurredAt: '2026-12-07T00:10:00.000Z',
      utcOffsetMinutes: 540,
      timeSource: 'manual',
    });
    fixture.session.changed();
  });
  await waitFor(() =>
    expect(screen.getByTestId(`diet-meal-photo-open-${photoId}`)).toHaveProp(
      'accessibilityRole',
      'button',
    ),
  );
  await open();
  expect(await screen.findByTestId(viewerImage)).toBeVisible();
  const changed = jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mock.calls.at(-1)?.[0];
  expect(changed).toHaveLength(1);
  expect(changed?.[0]?.text).toMatch(/^09:10\n/u);
  const replacement = screen.getByTestId(`diet-meal-photo-${photoId}-display`)
    .children[0];
  if (!replacement || typeof replacement === 'string')
    throw new Error('Expected replacement stamped cover');
  expect(replacement.props.source).toMatchObject({
    uri: `file:///s/${photoId}`,
    cache: 'reload',
  });
  expect(changed?.[0]?.key).not.toBe(original?.[0]?.key);
  expect((await repository.readMeal(mealId))?.photos).toEqual(stored.photos);
});

test('pending stamping shows a reduced-motion skeleton without exposing a clean cover', async () => {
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
  await screen.findByTestId('diet-meal-photo-skeleton', {
    includeHiddenElements: true,
  });
  expect(screen.queryByText('시각 표시 준비 중')).toBeNull();
  expect(screen.getByTestId(`diet-meal-photo-open-${photoId}`)).toBeBusy();
  await open();
  expect(screen.queryByTestId(viewerImage)).toBeNull();
});
