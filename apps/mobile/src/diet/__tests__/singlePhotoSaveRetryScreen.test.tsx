import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { NavigationLeaveState } from '../../navigation/navigationLeaveGuard';
import { DietHomeRoute } from '../DietHomeRoute';
import { askToRetrySave, chooseAddPhotoSource } from '../dietPrompts';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

// The home stays locked while a single photo is saved or the retry question is open.
let mockLeaveState: NavigationLeaveState | null = null;
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: (state: NavigationLeaveState) => {
    mockLeaveState = state;
  },
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  askToRetrySave: jest.fn(async () => false),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  mockLeaveState = null;
  jest.clearAllMocks();
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

function renderHome() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

/** The next retry question stays open until the test answers it. */
function holdRetryQuestion() {
  let answer: (retry: boolean) => void = () => undefined;
  jest.mocked(askToRetrySave).mockImplementationOnce(
    () =>
      new Promise<boolean>(resolve => {
        answer = resolve;
      }),
  );
  return (retry: boolean) => answer(retry);
}

async function addPhotoThatFailsToSave() {
  const added = storedResult('7', '2026-12-07T03:10:00');
  fixture.enqueue([added]);
  jest
    .spyOn(fixture.repository, 'saveDrafts')
    .mockRejectedValueOnce(
      Object.assign(new Error('database'), { savedMealIds: [] }),
    );
  await renderHome();
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await act(async () => undefined);
  return added;
}

test('the add buttons and leaving stay locked while the retry question is open', async () => {
  const answer = holdRetryQuestion();
  const added = await addPhotoThatFailsToSave();
  expect(askToRetrySave).toHaveBeenCalledWith('저장하지 못했어요.', 'album');
  expect(mockLeaveState).toEqual(
    expect.objectContaining({ canLeave: false, hasOngoingOperation: true }),
  );
  expect(screen.getByTestId('diet-add')).toBeDisabled();
  // A second tap neither opens the picker nor starts another save.
  await fireEvent.press(screen.getByTestId('diet-add'));
  await fireEvent.press(screen.getByTestId('diet-empty-add'));
  expect(chooseAddPhotoSource).toHaveBeenCalledTimes(1);
  expect(fixture.files.has(added.id)).toBe(true);

  await act(async () => answer(true));
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
  const saved = await fixture.repository.readMeal(`meal-${added.id}`);
  expect(saved?.photos.map(photo => photo.id)).toEqual([added.id]);
  expect(mockLeaveState).toEqual(expect.objectContaining({ canLeave: true }));
  expect(chooseAddPhotoSource).toHaveBeenCalledTimes(1);
});

test('cancelling the retry unlocks the home and removes the photo', async () => {
  const answer = holdRetryQuestion();
  const added = await addPhotoThatFailsToSave();
  await act(async () => answer(false));
  expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();
  expect(fixture.files.has(added.id)).toBe(false);
  expect(mockLeaveState).toEqual(expect.objectContaining({ canLeave: true }));
  expect(screen.getByTestId('diet-add')).not.toBeDisabled();
  expect(fixture.actions.push).not.toHaveBeenCalled();
});
