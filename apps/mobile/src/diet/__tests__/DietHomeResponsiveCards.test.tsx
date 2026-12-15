import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { ComponentRef, Ref } from 'react';
import type { ScrollView, ScrollViewProps } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

type ScrollCommand = ComponentRef<typeof ScrollView>['scrollTo'];

jest.mock('react-native/Libraries/Components/ScrollView/ScrollView', () => {
  const { useImperativeHandle, useState } =
    jest.requireActual<typeof import('react')>('react');
  const { requireNativeComponent } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const Host = requireNativeComponent<
    ScrollViewProps & { scrollToMock: ScrollCommand }
  >('RCTScrollView');

  return {
    __esModule: true,
    default: function TestScrollView({
      ref,
      ...props
    }: ScrollViewProps & { ref?: Ref<{ scrollTo: ScrollCommand }> }) {
      const [scrollTo] = useState(() =>
        jest.fn<ReturnType<ScrollCommand>, Parameters<ScrollCommand>>(),
      );
      useImperativeHandle(ref, () => ({ scrollTo }), [scrollTo]);
      return <Host {...props} scrollToMock={scrollTo} />;
    },
  };
});

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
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
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest
    .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 920, height: 680, fontScale: 1, scale: 3 });
});
afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

async function renderHome() {
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meals');
}

const resize = (target: ReturnType<typeof screen.getByTestId>, width: number) =>
  fireEvent(target, 'layout', { nativeEvent: { layout: { width } } });

test('wide card order, opening and share selection follow the same saved day order', async () => {
  const lunch = await saveExportMeal(fixture, '2026-12-07T03:34:00.000Z', 2);
  const breakfast = await saveExportMeal(
    fixture,
    '2026-12-06T23:05:00.000Z',
    1,
  );
  const dinner = await saveExportMeal(fixture, '2026-12-07T09:00:00.000Z', 1);
  const yesterday = await saveExportMeal(
    fixture,
    '2026-12-06T03:34:00.000Z',
    1,
  );
  await renderHome();
  const list = () => screen.getByTestId('diet-meals');
  const orderedCards = () =>
    within(list())
      .getAllByRole('button')
      .map(card => card.props.testID);
  const expected = [breakfast, lunch, dinner].map(
    ({ mealId }) => `diet-meal-card-${mealId}`,
  );
  await resize(list(), 350);
  expect(orderedCards()).toEqual(expected);
  await resize(list(), 800);
  expect(orderedCards()).toEqual(expected);
  expect(screen.getAllByTestId('diet-meal-grid-cell')[2]).toHaveStyle({
    width: 392,
  });
  expect(screen.getByTestId('diet-date-heading')).toHaveTextContent(
    /^2026년 12월 7일 \(?월\)? · 오늘$/,
  );

  await fireEvent.press(screen.getByTestId('diet-date-previous'));
  const yesterdayCard = `diet-meal-card-${yesterday.mealId}`;
  await screen.findByTestId(yesterdayCard);
  for (const width of [350, 800, 350]) {
    await resize(list(), width);
    expect(screen.getByTestId('diet-date-heading')).toHaveTextContent(
      /^2026년 12월 6일 \(?일\)?$/,
    );
    expect(screen.getByTestId('diet-week-day-2026-12-06')).toBeSelected();
    expect(orderedCards()).toEqual([yesterdayCard]);
    const [only] = screen.getAllByTestId('diet-meal-grid-cell');
    expect(only).toHaveStyle({ width: width === 800 ? 392 : 350 });
  }
  await fireEvent.press(screen.getByTestId('diet-date-today'));
  const lunchCard = await screen.findByTestId(expected[1]!);
  await resize(list(), 800);
  expect(screen.getByTestId('diet-week-day-2026-12-07')).toBeSelected();
  await waitFor(() => expect(lunchCard).toBeEnabled());
  await fireEvent.press(lunchCard);
  expect(fixture.session.getState().openMealId).toBe(lunch.mealId);
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');

  fixture.actions.push.mockClear();
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-cancel');
  await fireEvent.press(screen.getByTestId(expected[2]!));
  expect(screen.getByTestId(expected[2]!)).toBeSelected();
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    /식사 1개, 사진 1장 내보내기/,
  );
  expect(orderedCards()).toEqual(expected);
  expect(fixture.actions.push).not.toHaveBeenCalled();
});

async function openSecondPhoto() {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:34:00.000Z', 3);
  await saveExportMeal(fixture, '2026-12-07T04:30:00.000Z', 1);
  await renderHome();
  const list = screen.getByTestId('diet-meals');
  const card = screen.getByTestId(`diet-meal-card-${meal.mealId}`);
  const photoArea = () =>
    within(card).getByTestId('diet-meal-card-photo-area', {
      includeHiddenElements: true,
    });
  const pager = () =>
    within(photoArea()).getByTestId('diet-meal-card-pager', {
      includeHiddenElements: true,
    });
  const scrollTo: unknown = pager().props.scrollToMock;
  expect(typeof scrollTo === 'function' && jest.isMockFunction(scrollTo)).toBe(
    true,
  );
  const momentum = (x: number, width: number) =>
    fireEvent(pager(), 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x }, layoutMeasurement: { width } },
    });
  const position = (value: string) =>
    within(photoArea()).getByText(value, { includeHiddenElements: true });
  const content = (width: number) =>
    fireEvent(pager(), 'contentSizeChange', width * 3, (width * 3) / 4);
  const layout = async (listWidth: number, cardWidth: number) => {
    await resize(list, listWidth);
    await resize(photoArea(), cardWidth);
  };
  const swipe = async (x: number, width: number) => {
    await fireEvent(pager(), 'scrollBeginDrag');
    await momentum(x, width);
  };
  const next = () =>
    fireEvent(card, 'accessibilityAction', {
      nativeEvent: { actionName: 'nextPhoto' },
    });
  const expectScrollTo = (x: number) =>
    expect(scrollTo).toHaveBeenLastCalledWith({ x, animated: false });

  await layout(350, 350);
  await swipe(350, 350);
  expect(position('2/3')).toBeTruthy();
  return {
    photoArea,
    layout,
    momentum,
    position,
    content,
    swipe,
    next,
    expectScrollTo,
  };
}

test('resizing preserves the current photo and builds the next photo action from the new width', async () => {
  const input = await openSecondPhoto();
  await input.layout(800, 392);
  await input.momentum(0, 350);
  await input.content(350);
  await input.content(392);
  input.expectScrollTo(392);
  expect(input.position('2/3')).toBeTruthy();
  expect(input.photoArea()).toHaveStyle({ aspectRatio: 4 / 3 });
  await input.next();
  input.expectScrollTo(784);
  expect(input.position('3/3')).toBeTruthy();
});

test.each(['missing', 'previous width only'])(
  'restores the current photo when content size reports are %s',
  async report => {
    const input = await openSecondPhoto();
    await input.layout(800, 392);
    await input.layout(350, 350);
    if (report === 'previous width only') await input.content(392);
    await waitFor(() => input.expectScrollTo(350));
    expect(input.position('2/3')).toBeTruthy();
    await input.next();
    input.expectScrollTo(700);
    expect(input.position('3/3')).toBeTruthy();
  },
);

test('ignores momentum from before reflow even when it matches the current width', async () => {
  const input = await openSecondPhoto();
  await input.layout(800, 392);
  await input.layout(350, 350);
  await input.content(350);
  input.expectScrollTo(350);
  await input.momentum(0, 350);
  expect(input.position('2/3')).toBeTruthy();
  await input.next();
  input.expectScrollTo(700);
  expect(input.position('3/3')).toBeTruthy();
  await input.swipe(0, 350);
  expect(input.position('1/3')).toBeTruthy();
});
