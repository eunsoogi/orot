import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { MealCard } from '../MealCard';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

const card = (id: string) => screen.getByTestId('diet-meal-card-' + id);
const pager = () =>
  screen.getByTestId('diet-meal-card-pager', { includeHiddenElements: true });
const area = () =>
  screen.getByTestId('diet-meal-card-photo-area', {
    includeHiddenElements: true,
  });
const next = async (id: string) =>
  fireEvent(card(id), 'accessibilityAction', {
    nativeEvent: { actionName: 'nextPhoto' },
  });
const badge = (value: string) =>
  within(area()).getByText(value, { includeHiddenElements: true });

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

test('one photo has no horizontal scroll responder and the original card still opens', async () => {
  const f = await dietScreenFixture('2026-12-07');
  try {
    const selected = await saveExportMeal(f, '2026-12-07T03:34:00.000Z', 1);
    const meal = await f.repository.readMeal(selected.mealId);
    if (!meal) throw new Error('missing seeded meal');
    const open = jest.fn();
    await render(<MealCard stored={meal} onOpen={open} files={null} />);
    expect(
      screen.queryByTestId('diet-meal-card-pager', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    expect(card(selected.mealId).props.accessibilityActions).toBeUndefined();
    await fireEvent.press(card(selected.mealId));
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('a reused card rejects queued momentum from the retired meal and never changes the successor page', async () => {
  const f = await dietScreenFixture('2026-12-07');
  try {
    const a = await saveExportMeal(f, '2026-12-07T03:34:00.000Z', 3);
    const b = await saveExportMeal(f, '2026-12-07T04:34:00.000Z', 3);
    const mealA = await f.repository.readMeal(a.mealId);
    const mealB = await f.repository.readMeal(b.mealId);
    if (!mealA || !mealB) throw new Error('missing seeded meals');
    const openB = jest.fn();
    const view = await render(
      <MealCard stored={mealA} onOpen={jest.fn()} files={null} />,
    );
    await fireEvent(area(), 'layout', {
      nativeEvent: { layout: { width: 320 } },
    });
    await next(a.mealId);
    expect(badge('2/3')).toBeTruthy();
    const oldMomentum = pager().props.onMomentumScrollEnd;
    await fireEvent(pager(), 'scrollBeginDrag');
    await view.rerender(
      <MealCard stored={mealB} onOpen={openB} files={null} />,
    );
    expect(badge('1/3')).toBeTruthy();
    await fireEvent(area(), 'layout', {
      nativeEvent: { layout: { width: 392 } },
    });
    await fireEvent(pager(), 'scrollBeginDrag');
    await act(() =>
      oldMomentum({
        nativeEvent: {
          contentOffset: { x: 784 },
          layoutMeasurement: { width: 392 },
        },
      }),
    );
    expect(badge('1/3')).toBeTruthy();
    await fireEvent(pager(), 'momentumScrollEnd', {
      nativeEvent: {
        contentOffset: { x: 392 },
        layoutMeasurement: { width: 392 },
      },
    });
    expect(badge('2/3')).toBeTruthy();
    expect(openB).not.toHaveBeenCalled();
    await fireEvent.press(card(b.mealId));
    expect(openB).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('retired media ignores queued drag/actions without opening files outside the meal', async () => {
  const f = await dietScreenFixture('2026-12-07');
  try {
    const a = await saveExportMeal(f, '2026-12-07T03:34:00.000Z', 3, [1]);
    const b = await saveExportMeal(f, '2026-12-07T04:34:00.000Z', 1);
    const resolved = await f.repository.photoFiles([
      ...a.photoIds,
      ...b.photoIds,
    ]);
    const mealA = await f.repository.readMeal(a.mealId);
    if (!mealA) throw new Error('missing seeded meal');
    let current = true;
    const open = jest.fn(),
      startDrag = jest.fn();
    const view = await render(
      <MealCard
        stored={mealA}
        files={resolved}
        onOpen={open}
        mediaCurrent={() => current}
        onMediaDragStart={startDrag}
      />,
    );
    expect(pager().props).toMatchObject({
      horizontal: true,
      directionalLockEnabled: true,
      pagingEnabled: true,
    });
    const photoArea = within(area());
    expect(
      photoArea.getByText('사진을 찾을 수 없어요.', {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    const mounted = JSON.stringify(view.toJSON());
    const first = resolved[a.photoIds[0]!]!.thumbnail;
    const last = resolved[a.photoIds[2]!]!.thumbnail;
    expect(mounted).toContain(first);
    expect(mounted).toContain(last);
    expect(mounted.indexOf(first)).toBeLessThan(mounted.indexOf(last));
    expect(mounted).not.toContain(resolved[b.photoIds[0]!]!.thumbnail);
    await fireEvent(area(), 'layout', {
      nativeEvent: { layout: { width: 320 } },
    });
    await fireEvent(pager(), 'scrollBeginDrag');
    expect(startDrag).toHaveBeenCalledTimes(1);
    current = false;
    await fireEvent(pager(), 'momentumScrollEnd', {
      nativeEvent: {
        contentOffset: { x: 640 },
        layoutMeasurement: { width: 320 },
      },
    });
    await next(a.mealId);
    await fireEvent(pager(), 'scrollBeginDrag');
    expect(startDrag).toHaveBeenCalledTimes(1);
    expect(badge('1/3')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    f.close();
  }
});
