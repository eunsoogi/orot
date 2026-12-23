import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { pageActionDescriptor } from '../../navigation/navigationActionDescriptor';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
} from '../testSupport/dietDuoSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

/** Synthetic meals. The payload is checked here; UIKit colours it in the native tests. */
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(),
}));
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(useNavigationActionPlacement).mockReturnValue('header');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});
afterEach(() => fixture.close());

interface TonePayload {
  readonly primary?: boolean;
  readonly destructive?: boolean;
  readonly neutralSelection?: boolean;
}

/** The precedence that GlassIconButton and NavigationActionTone share. */
function tone(action?: TonePayload) {
  if (!action || action.neutralSelection) return 'neutral';
  if (action.destructive) return 'warning';
  return action.primary ? 'accent' : 'neutral';
}

const buttons = () =>
  within(screen.getByTestId('diet-home-title-actions')).getAllByRole('button');
const tones = () =>
  Object.fromEntries(
    buttons().map(button => [
      button.props.testID,
      tone(button.props.navigationAction),
    ]),
  );
/** Order, sizes and the position of the row that holds the buttons. */
const placement = () => ({
  buttons: buttons().map(button => [
    button.props.testID,
    StyleSheet.flatten(button.props.style),
  ]),
  row: StyleSheet.flatten(
    screen.getByTestId('diet-home-title-actions').props.style,
  ),
});
const selectionTones = {
  'diet-export-cancel': 'neutral',
  'diet-export-execute': 'neutral',
  'diet-export-delete': 'warning',
};

test('header Add and Share stay neutral, and only Delete has the warning tone in every state', async () => {
  const { mealId } = await saveExportMeal(
    fixture,
    '2026-12-07T05:00:00.000Z',
    1,
  );
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meals');
  expect(tones()).toEqual({
    'diet-export-select': 'neutral',
    'diet-add': 'neutral',
  });

  await fireEvent.press(screen.getByTestId('diet-export-select'));
  const remove = () => screen.getByTestId('diet-export-delete');
  expect(remove()).toBeDisabled();
  expect(tones()).toEqual(selectionTones);
  const before = placement();
  expect(before.buttons.map(([id]) => id)).toEqual(Object.keys(selectionTones));
  for (const [, style] of before.buttons)
    expect(style).toMatchObject({ width: 44, height: 44 });

  await fireEvent.press(screen.getByTestId(`diet-meal-card-${mealId}`));
  expect(remove()).not.toBeDisabled();
  expect(tones()).toEqual(selectionTones);
  expect(placement()).toEqual(before);

  let cancelShare = () => {};
  const share = jest.mocked(fixture.native.exportStampedPhotos);
  share.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        cancelShare = () => resolve({ status: 'cancelled', missing: 0 });
      }),
  );
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  expect(remove()).toBeDisabled();
  expect(tones()).toEqual(selectionTones);
  expect(placement()).toEqual(before);

  await act(async () => cancelShare());
  await waitFor(() => expect(remove()).not.toBeDisabled());
  expect(tones()).toEqual(selectionTones);
  expect(placement()).toEqual(before);
});

test('Delete has the same tone in the side and bottom layouts', async () => {
  await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
  jest.mocked(useNavigationActionPlacement).mockReturnValue('contextual');
  await render(
    <DuoHost fixture={fixture} layout={duo}>
      <DietHomeRoute actions={fixture.actions} />
    </DuoHost>,
  );
  await screen.findByTestId('diet-meals');
  await pressRail('diet-export-select');
  // Both layouts send this descriptor to the native dock.
  const remove = railActions().find(({ id }) => id === 'diet-export-delete')!;
  expect(tone(pageActionDescriptor(remove, false))).toBe(
    selectionTones['diet-export-delete'],
  );
});
