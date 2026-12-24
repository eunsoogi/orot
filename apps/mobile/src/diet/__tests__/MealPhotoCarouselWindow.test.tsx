import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { MealPhotoCarousel } from '../MealPhotoCarousel';
import { useMealPhotoPager } from '../useMealPhotoPager';

/** A meal of 100 photos mounts only the photos near the visible one. Synthetic ids only. */
const photos = Array.from({ length: 100 }, (_, index) => ({ id: `p${index}` }));
let move: (offset: number) => void;

function Carousel() {
  const pager = useMealPhotoPager('meal', photos);
  move = pager.moveBy;
  return (
    <MealPhotoCarousel
      photos={photos}
      pager={pager}
      style={{}}
      testID="area"
      scrollTestID="pager"
      renderPhoto={photo => <View testID={`photo-${photo.id}`} />}
    />
  );
}

const mounted = () =>
  screen
    .getAllByTestId(/^photo-p/u)
    .map(photo => Number(String(photo.props.testID).slice('photo-p'.length)));
const scrolled = (page: number) => ({
  nativeEvent: {
    contentOffset: { x: page * 300 },
    layoutMeasurement: { width: 300 },
  },
});

async function renderCarousel() {
  await render(<Carousel />);
  await fireEvent(screen.getByTestId('area'), 'layout', {
    nativeEvent: { layout: { width: 300 } },
  });
  return screen.getByTestId('pager');
}

test('opening mounts the first photos only, and every page keeps its place', async () => {
  const pager = await renderCarousel();
  expect(mounted()).toEqual([0, 1, 2]);
  expect(screen.getByText('1/100')).toBeTruthy();
  const content = pager.children[0] as typeof pager;
  expect(content.children).toHaveLength(100);
});

test('a fast swipe mounts photos around the passing page, then only around the settled one', async () => {
  const pager = await renderCarousel();
  await fireEvent(pager, 'scrollBeginDrag');
  for (const page of [10, 40, 60]) {
    await fireEvent(pager, 'scroll', scrolled(page));
    expect(mounted()).toEqual([
      0,
      1,
      2,
      ...[-2, -1, 0, 1, 2].map(near => page + near),
    ]);
  }
  await fireEvent(pager, 'momentumScrollEnd', scrolled(60));
  expect(mounted()).toEqual([58, 59, 60, 61, 62]);
  expect(screen.getByText('61/100')).toBeTruthy();
});

test('moving with an accessibility action mounts the photos around the new page', async () => {
  await renderCarousel();
  await act(async () => move(99));
  expect(mounted()).toEqual(expect.arrayContaining([97, 98, 99]));
  expect(mounted().length).toBeLessThanOrEqual(6);
});
