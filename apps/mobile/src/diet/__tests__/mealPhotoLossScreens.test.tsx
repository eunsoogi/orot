import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealIdsFor } from '../dietRegistration';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

// #3247 screen regressions; synthetic photos only.
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

// Card photos are hidden from accessibility; the card speaks one summary instead.
const hidden = { includeHiddenElements: true };

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

async function saveMeal(capturedAt: string, digit: string) {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return photo.id;
}

function renderHome() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

test('the home list looks its photo files up again after every stored change', async () => {
  const lunch = await saveMeal('2026-12-07T03:05:00.000Z', '1');
  const coffee = await saveMeal('2026-12-07T03:57:00.000Z', '2');
  await renderHome();
  await screen.findByTestId('diet-meals');
  expect(screen.queryByText('사진을 찾을 수 없어요.', hidden)).toBeNull();
  // A file disappears while the list is open; the next write must not keep showing it.
  fixture.files.delete(coffee);
  await act(async () => fixture.session.changed());
  expect(
    await screen.findAllByText('사진을 찾을 수 없어요.', hidden),
  ).toHaveLength(1);
  // And a file that is present again shows again.
  fixture.store(coffee);
  await act(async () => fixture.session.changed());
  expect(screen.queryByText('사진을 찾을 수 없어요.', hidden)).toBeNull();
  expect(fixture.files.has(lunch)).toBe(true);
});

test('adding photos waits for launch reconciliation so new files are not removed as orphans', async () => {
  await saveMeal('2026-12-07T03:05:00.000Z', '1');
  const reconcile = fixture.native.reconcilePhotoFiles;
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  fixture.native.reconcilePhotoFiles = jest.fn(async retained => {
    await gate;
    await reconcile(retained);
  });
  await renderHome();
  const added = storedResult('9', '2026-12-07T13:57:00');
  fixture.enqueue([added]);
  // Tap 사진 추가 while the launch cleanup is still running.
  await fireEvent.press(screen.getByTestId('diet-add'));
  await act(async () => release());
  await screen.findByTestId('diet-meals');
  await act(async () => undefined);
  const saved = await fixture.repository.readMeal(`meal-${added.id}`);
  expect(saved?.photos.map(photo => photo.id)).toEqual([added.id]);
  expect(fixture.files.has(added.id)).toBe(true);
});
