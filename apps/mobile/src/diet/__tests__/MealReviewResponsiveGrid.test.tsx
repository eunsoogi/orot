import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, View } from 'react-native';
import { MealReviewRoute } from '../MealReviewRoute';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));

const native =
  jest.requireActual<typeof import('react-native')>('react-native');
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let savedAlert: jest.SpiedFunction<typeof Alert.alert>;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  savedAlert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(native, 'useWindowDimensions').mockReturnValue({
    width: 1000,
    height: 700,
    scale: 3,
    fontScale: 1,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  return fixture.close();
});

const hashDigits = ['a', 'b', 'c', 'd'];

function seed(count: number, firstWithTwo = false) {
  const photos = hashDigits
    .slice(0, count)
    .map((digit, index) =>
      preparedPhoto(digit, `2026-12-07T0${3 + index}:00:00.000Z`),
    );
  const drafts = photos.map(photo => ({ key: photo.id, photos: [photo] }));
  if (firstWithTwo) {
    drafts[0]!.photos.push(preparedPhoto('e', '2026-12-07T03:05:00.000Z'));
  }
  fixture.store(
    ...drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
  );
  fixture.session.update({ review: { drafts, registered: 0, failures: [] } });
  return photos.map(photo => photo.id);
}

function show(direction: 'ltr' | 'rtl' = 'ltr') {
  return render(
    <View style={{ direction }}>
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <MealReviewRoute actions={fixture.actions} />
      </DietProviders>
    </View>,
  );
}

const layout = (width: number) =>
  fireEvent(screen.getByTestId('diet-review-meals'), 'layout', {
    nativeEvent: { layout: { width } },
  });

const cells = () => screen.getAllByTestId(/^diet-review-meal-cell-/u);
const gutters = () => screen.queryAllByTestId(/^diet-review-merge-gutter-/u);
const breaks = () => screen.queryAllByTestId(/^diet-review-merge-break-/u);

function expectPhotoGeometry(cell: ReturnType<typeof cells>[number]) {
  expect(cell).toHaveStyle({ width: 344 });
  expect(
    within(cell).getByTestId('diet-meal-card-photo-area', {
      includeHiddenElements: true,
    }),
  ).toHaveStyle({ aspectRatio: 4 / 3, width: '100%' });
}

test.each([1, 2, 3, 4])(
  'keeps width-based slots through adjacent edits with an initial count of %i',
  async count => {
    seed(count);
    await show();
    await layout(320);
    expect(cells()).toHaveLength(count);
    expect(gutters()).toHaveLength(0);
    expect(breaks()).toHaveLength(count - 1);
    for (const cell of cells()) expect(cell).toHaveStyle({ width: 320 });

    await layout(732);
    expect(screen.getByTestId('diet-review-meals-grid')).toHaveStyle({
      width: 732,
    });
    expect(gutters()).toHaveLength(Math.floor(count / 2));
    expect(breaks()).toHaveLength(count > 2 ? 1 : 0);
    cells().forEach((cell, index) => {
      expect(
        within(cell).getByTestId(`diet-review-draft-${index}`),
      ).toBeVisible();
      expectPhotoGeometry(cell);
    });
    const controls = screen.queryAllByRole('button', {
      name: '두 식사 합치기',
    });
    expect(controls).toHaveLength(count - 1);
    for (const button of controls)
      expect(button).toHaveStyle({ width: 44, height: 44 });
    if (count < 2) return;
    const pair = count === 2 ? 1 : 2;
    await fireEvent.press(screen.getByTestId(`diet-review-merge-${pair}`));
    expect(cells()).toHaveLength(count - 1);
    cells().forEach(expectPhotoGeometry);
    await fireEvent(
      screen.getByTestId(`diet-review-photo-pager-${pair - 1}`),
      'accessibilityAction',
      { nativeEvent: { actionName: 'nextPhoto' } },
    );
    await fireEvent.press(
      screen.getByRole('button', { name: '이 사진부터 나누기' }),
    );
    expect(cells()).toHaveLength(count);
    cells().forEach(expectPhotoGeometry);
  },
);

test.each(['ltr', 'rtl'] as const)(
  'the %s row-break + merges only the chronological pair and a stale press does not adopt a new pair',
  async direction => {
    const [first, second, third, fourth] = seed(4);
    await show(direction);
    await layout(920);
    const rowBreak = screen.getByTestId('diet-review-merge-break-2');
    const cross = within(rowBreak).getByTestId('diet-review-merge-2');
    expect(rowBreak).toHaveStyle({ alignItems: 'flex-start' });
    expect(
      within(screen.getByTestId('diet-review-merge-gutter-1')).getByTestId(
        'diet-review-merge-1',
      ),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('diet-review-merge-gutter-3')).getByTestId(
        'diet-review-merge-3',
      ),
    ).toBeVisible();
    const stale = cross.props.onPress;
    const save = jest.spyOn(fixture.repository, 'saveDrafts');
    await act(async () => {
      stale();
      stale();
      await fireEvent.press(screen.getByTestId('diet-review-save'));
    });
    await waitFor(() => expect(savedAlert).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
    expect(
      save.mock.calls[0]?.[0].map(draft => draft.photos.map(photo => photo.id)),
    ).toEqual([[first], [second, third], [fourth]]);
  },
);

test('retains the selected draft photo across reflow and keeps split icon accessible', async () => {
  seed(3, true);
  await show();
  await layout(320);
  const pager = screen.getByTestId('diet-review-photo-pager-0');
  await fireEvent(pager, 'accessibilityAction', {
    nativeEvent: { actionName: 'nextPhoto' },
  });
  const split = screen.getByRole('button', { name: '이 사진부터 나누기' });
  expect(split).toHaveStyle({ width: 44, height: 44 });
  expect(screen.queryByText('이 사진부터 나누기')).toBeNull();
  await layout(920);
  await fireEvent.press(
    screen.getByRole('button', { name: '이 사진부터 나누기' }),
  );
  expect(cells()).toHaveLength(4);
});

test.each([
  ['ltr', 320, 1],
  ['rtl', 920, 1],
  ['rtl', 320, 3.12],
  ['ltr', 920, 1.5],
] as const)(
  'keeps the %s %ipt review footer out of the split action layout at font scale %f',
  async (direction, width, fontScale) => {
    jest.spyOn(native, 'useWindowDimensions').mockReturnValue({
      width: 1000,
      height: 700,
      scale: 3,
      fontScale,
    });
    seed(3, true);
    await show(direction);
    await layout(width);
    expect(screen.getByTestId('diet-review-title')).toHaveTextContent(
      '식단 등록',
    );
    expect(screen.queryByText('등록 확인')).toBeNull();
    const footer = () => screen.getByTestId('diet-review-footer-0');
    const title = () => screen.getByTestId('diet-review-footer-title-0');
    const footerStyle = footer().props.style;
    const titleStyle = title().props.style;
    expect(footer()).toHaveStyle({ minHeight: 44 });
    expect(title()).toHaveStyle({ flexWrap: 'wrap', paddingEnd: 52 });
    expect(screen.queryByTestId('diet-review-footer-action-0')).toBeNull();

    await fireEvent(
      screen.getByTestId('diet-review-photo-pager-0'),
      'accessibilityAction',
      {
        nativeEvent: { actionName: 'nextPhoto' },
      },
    );
    const action = screen.getByTestId('diet-review-footer-action-0');
    expect(action).toHaveStyle({ position: 'absolute', end: 16, width: 44 });
    expect(action.props.pointerEvents).toBe('box-none');
    const split = within(action).getByRole('button', {
      name: '이 사진부터 나누기',
    });
    expect(split).toHaveStyle({ width: 44, height: 44 });
    expect(footer().props.style).toEqual(footerStyle);
    expect(title().props.style).toEqual(titleStyle);

    await fireEvent.press(split);
    expect(cells()).toHaveLength(4);
    expect(screen.getByTestId('diet-review-title')).toHaveTextContent(
      '식단 등록',
    );
    expect(screen.queryByTestId('diet-review-footer-action-0')).toBeNull();
    expect(footer().props.style).toEqual(footerStyle);
    expect(title().props.style).toEqual(titleStyle);
  },
);
