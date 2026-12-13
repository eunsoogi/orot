import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { DietNotice } from '../DietNotice';
import { mealIdsFor } from '../dietRegistration';
import { recoverMealMenuRecognitionOnce } from '../mealMenuRecognitionStore';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../mealMenuRecognitionStore', () => ({
  ...jest.requireActual('../mealMenuRecognitionStore'),
  recoverMealMenuRecognitionOnce: jest.fn(async () => {}),
}));
jest.mock('../DietNotice', () => {
  const actual = jest.requireActual('../DietNotice');
  return { ...actual, DietNotice: jest.fn(actual.DietNotice) };
});
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
}));
let mockToday = '2026-12-07';
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => mockToday,
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  mockToday = '2026-12-07';
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

async function saveMeal(capturedAt = '2026-12-07T03:34:10.000Z', digit = 'a') {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return `meal-${photo.id}`;
}

function renderHome() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

test('shows committed meals before cold photo recovery but holds photo actions', async () => {
  const mealId = await saveMeal();
  const pendingDeletion = await saveMeal('2026-12-07T06:20:00.000Z', 'b');
  await fixture.repository.deleteMeal(
    pendingDeletion,
    '2026-12-07T07:00:00.000Z',
  );
  let finishRecovery!: () => void;
  const heldRecovery = new Promise<void>(resolve => {
    finishRecovery = resolve;
  });
  jest
    .mocked(fixture.native.reconcilePhotoFiles)
    .mockImplementationOnce(() => heldRecovery);

  await renderHome();
  const cardId = `diet-meal-card-${mealId}`;
  const card = await screen.findByTestId(cardId);
  expect(fixture.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId(`diet-meal-card-${pendingDeletion}`)).toBeNull();
  expect(card).toBeDisabled();
  expect(fixture.native.photoFiles).not.toHaveBeenCalled();
  expect(screen.getByTestId('diet-export-select')).toBeDisabled();
  await fireEvent.press(card);
  expect(fixture.actions.push).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('diet-add'));
  expect(fixture.native.cameraStatus).not.toHaveBeenCalled();
  expect(fixture.native.pickPhotos).not.toHaveBeenCalled();

  await act(async () => finishRecovery());
  await waitFor(() =>
    expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1),
  );
  await waitFor(() =>
    expect(fixture.native.photoFiles).toHaveBeenCalledTimes(1),
  );
  expect(fixture.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId(cardId));
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
});

test('retains the stored list when best-effort photo recovery fails', async () => {
  const mealId = await saveMeal();
  jest
    .mocked(fixture.native.reconcilePhotoFiles)
    .mockRejectedValueOnce(new Error('fixture recovery failure'));
  await renderHome();
  const card = await screen.findByTestId(`diet-meal-card-${mealId}`);
  await waitFor(() => expect(card).toBeEnabled());
  expect(fixture.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('diet-load-error')).toBeNull();
  await fireEvent.press(card);
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
});

test('never publishes the prior repository day into a new recovery or load failure', async () => {
  const mealId = await saveMeal();
  const view = await renderHome();
  const cardId = `diet-meal-card-${mealId}`;
  await screen.findByTestId(cardId);
  await waitFor(() => expect(fixture.native.photoFiles).toHaveBeenCalled());
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await fireEvent.press(screen.getByTestId(cardId));
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    '식사 1개, 사진 1장 내보내기',
  );
  const other = await dietScreenFixture('2026-12-07');
  let failRead!: (reason: Error) => void;
  const heldRead = new Promise<never>((_, reject) => {
    failRead = reject;
  });
  jest.spyOn(other.repository, 'loadDay').mockReturnValueOnce(heldRead);
  try {
    await view.rerender(
      <DietProviders repository={other.repository} session={other.session}>
        <DietHomeRoute actions={other.actions} />
      </DietProviders>,
    );
    await waitFor(() =>
      expect(other.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByTestId('diet-loading')).toBeVisible();
    expect(screen.queryByTestId(cardId)).toBeNull();
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
    expect(screen.queryByTestId('diet-export-execute')).toBeNull();
    expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
    expect(screen.getByTestId('diet-export-select')).toBeDisabled();
    expect(other.native.photoFiles).not.toHaveBeenCalled();
    expect(other.actions.push).not.toHaveBeenCalled();
    await act(async () => failRead(new Error('fixture read failure')));
    expect(await screen.findByTestId('diet-load-error')).toBeVisible();
    expect(screen.queryByTestId(cardId)).toBeNull();
    expect(other.native.photoFiles).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    other.close();
  }
});

test('duplicate-photo notices and their links retire when the repository changes', async () => {
  const mealId = await saveMeal();
  const view = await renderHome();
  await screen.findByTestId(`diet-meal-card-${mealId}`);
  fixture.enqueue([storedResult('a', '2026-12-07T03:34:10.000Z')]);
  await fireEvent.press(screen.getByTestId('diet-add'));
  await screen.findByTestId('diet-notice-open-existing');
  const staleOpenMeal = jest.mocked(DietNotice).mock.lastCall?.[0].onOpenMeal;
  expect(staleOpenMeal).toEqual(expect.any(Function));
  const other = await dietScreenFixture('2026-12-07');
  try {
    await view.rerender(
      <DietProviders repository={other.repository} session={other.session}>
        <DietHomeRoute actions={other.actions} />
      </DietProviders>,
    );
    await screen.findByTestId('diet-empty');
    expect(screen.queryByTestId('diet-notice')).toBeNull();
    await act(async () => staleOpenMeal?.(mealId));
    expect(fixture.actions.push).not.toHaveBeenCalled();
    expect(other.actions.push).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    other.close();
  }
});

test('saved thumbnails do not wait for unrelated recognition recovery', async () => {
  const id = await saveMeal();
  let complete!: () => void;
  const recognition = new Promise<void>(resolve => {
    complete = resolve;
  });
  jest.mocked(recoverMealMenuRecognitionOnce).mockReturnValueOnce(recognition);
  const view = await renderHome();
  try {
    const card = await screen.findByTestId(`diet-meal-card-${id}`);
    await waitFor(() =>
      expect(recoverMealMenuRecognitionOnce).toHaveBeenCalled(),
    );
    expect(fixture.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(fixture.native.photoFiles).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(JSON.stringify(view.toJSON())).toMatch(/file:\/\/\/t\//u),
    );
    expect(card).toBeDisabled();
    expect(fixture.actions.push).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('diet-add'));
    expect(fixture.native.pickPhotos).not.toHaveBeenCalled();
    await act(async () => complete());
    await waitFor(() =>
      expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1),
    );
    expect(card).toBeEnabled();
  } finally {
    complete();
    await view.unmount();
  }
});
