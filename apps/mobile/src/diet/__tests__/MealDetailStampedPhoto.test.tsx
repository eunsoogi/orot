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
const manage = () =>
  fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
const viewerImage = 'diet-meal-photo-viewer-image';

test('shows an uncropped compact preview and opens then dismisses the clean photo', async () => {
  await renderDetail(fixture.repository);
  const display = screen.getByTestId(`diet-meal-photo-${photoId}-display`);
  const [image] = display.children as { props: { resizeMode?: string } }[];
  expect(image?.props.resizeMode).toBe('contain');
  expect(screen.queryByTestId('diet-meal-remove-photo')).toBeNull();
  await open();
  expect(await screen.findByTestId(viewerImage)).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-meal-photo-viewer-close'));
  expect(screen.queryByTestId(viewerImage)).toBeNull();
  expect((await fixture.repository.readMeal(mealId))?.photos).toHaveLength(1);
});

test('uses the selected ready stamp only in the full viewer and falls back to the clean photo', async () => {
  await renderDetail(stamped());
  await waitFor(() =>
    expect(fixture.native.ensureStampedPhotos).toHaveBeenCalled(),
  );
  await open();
  const image = await screen.findByTestId(viewerImage);
  expect(image.props.source.uri).toBe(`file:///s/${photoId}`);
  await fireEvent(image, 'error');
  expect(screen.getByTestId(viewerImage).props.source.uri).not.toBe(
    `file:///s/${photoId}`,
  );
  expect(
    screen.getByTestId(`diet-meal-photo-${photoId}-display`),
  ).toBeVisible();
});

test('a failed stamp leaves the clean photo available at full size', async () => {
  jest.mocked(fixture.native.ensureStampedPhotos).mockResolvedValueOnce({
    [photoId]: { status: 'failed', reason: 'failed' },
  } as Record<string, MealPhotoStampResult>);
  await renderDetail(stamped());
  await open();
  expect(screen.getByTestId(viewerImage).props.source.uri).not.toBe(
    `file:///s/${photoId}`,
  );
});

test('changing meal time retires the old full viewer', async () => {
  const repository = stamped();
  await renderDetail(repository);
  await open();
  expect(screen.getByTestId(viewerImage)).toBeVisible();
  const stored = (await repository.readMeal(mealId))!;
  await act(async () => {
    await repository.updateMeal({
      ...stored.meal,
      occurredAt: '2026-12-07T00:10:00.000Z',
      timeSource: 'manual',
    });
    fixture.session.changed();
  });
  await waitFor(() => expect(screen.queryByTestId(viewerImage)).toBeNull());
});

test('slow stamping is disclosed only in photo management and never needs a spinner', async () => {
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
  await screen.findByTestId(`diet-meal-photo-${photoId}-display`);
  expect(screen.queryByTestId('diet-meal-stamp-preparing')).toBeNull();
  await manage();
  expect(
    await screen.findByTestId('diet-meal-stamp-preparing'),
  ).toHaveTextContent('시각 표시 준비 중');
  expect(JSON.stringify(screen.toJSON())).not.toContain(
    '"type":"ActivityIndicator"',
  );
});
