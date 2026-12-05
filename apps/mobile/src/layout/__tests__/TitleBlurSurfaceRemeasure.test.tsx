import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { TitleBlurSurface, titleBlurResampleMs } from '../TitleBlurSurface';

const hidden = { includeHiddenElements: true };
type Measure = (
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
const measurable = View as unknown as {
  prototype: { measureInWindow: Measure };
};
afterEach(() => jest.restoreAllMocks());

// 1044pt window, 960pt lane at y=24, 84pt right rail (synthetic).
const window = { x: 0, y: 0, width: 1044, height: 700 };
const frame = {
  windowFrame: window,
  viewportFrame: window,
  availableContentFrame: { x: 0, y: 24, width: 960, height: 656 },
  reservedRegions: [],
  side: 'right' as const,
  navigationFrame: null,
};
const sample = { y: 24 };
const lane = frame.availableContentFrame;

/** One shared blur under an ancestor whose top margin can move it. */
function Scene() {
  const [offset, setOffset] = useState(0);
  return (
    <NavigationContentFrameContext.Provider value={frame}>
      <Pressable testID="move" onPress={() => setOffset(30)} />
      <View style={{ marginTop: offset }}>
        <TitleBlurSurface
          testID="host"
          materialFrameTestID="material"
          initialHeight={66}
          reach={40}
          solidBottomInset={40}
        >
          <View />
        </TitleBlurSurface>
      </View>
    </NavigationContentFrameContext.Provider>
  );
}

beforeEach(() => {
  sample.y = 24;
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(callback => callback(0, sample.y, 960, 66));
});

const material = () => screen.getByTestId('material', hidden);
const layout = (y: number) =>
  fireEvent(screen.getByTestId('host'), 'layout', {
    nativeEvent: { layout: { x: 0, y, width: 960, height: 66 } },
  });

test('the first frame stays inside its host until the title is laid out', async () => {
  await render(<Scene />);
  expect(screen.getAllByTestId('material', hidden)).toHaveLength(1);
  expect(material()).toHaveStyle({ top: 0, start: 0, end: 0, bottom: -40 });
  await layout(0);
  expect(material()).toHaveStyle({ top: -24, start: 0, end: -84 });
});

test('a same-size title moved within its parent follows its new position', async () => {
  await render(<Scene />);
  await layout(0);
  expect(material()).toHaveStyle({ top: -24, end: -84 });
  sample.y = 54;
  await layout(30);
  expect(material()).toHaveStyle({ top: 0, end: -84, bottom: -40 });
  sample.y = 24;
  await layout(0);
  expect(material()).toHaveStyle({ top: -24, end: -84 });
});

test('a title moved by an ancestor, with no host layout event, follows it', async () => {
  await render(<Scene />);
  await layout(0);
  expect(material()).toHaveStyle({ top: -24, end: -84 });
  sample.y = 54;
  await fireEvent.press(screen.getByTestId('move'));
  expect(screen.getAllByTestId('material', hidden)).toHaveLength(1);
  expect(material()).toHaveStyle({ top: 0, end: -84, bottom: -40 });
});

// 600pt and full-width titles at and below the content top.
test.each([
  ['a 600pt title 30pt below the content top', 20, 30, 600, -20, 0],
  ['a full-width title 30pt below the content top', 0, 30, 960, 0, 0],
  ['a full-width title at the content top', 0, 0, 960, 0, -24],
])('%s spans the window width', async (_case, dx, dy, width, start, top) => {
  sample.y = lane.y + dy;
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(callback => callback(lane.x + dx, sample.y, width, 66));
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <TitleBlurSurface
        testID="host"
        materialFrameTestID="material"
        initialHeight={66}
        reach={52}
        solidBottomInset={40}
      >
        <View />
      </TitleBlurSurface>
    </NavigationContentFrameContext.Provider>,
  );
  await fireEvent(screen.getByTestId('host'), 'layout', {
    nativeEvent: { layout: { x: dx, y: dy, width, height: 66 } },
  });
  // The measured position, not the lane origin, decides the upward reach.
  expect(screen.getByTestId('material', hidden)).toHaveStyle({
    start,
    end: -(1044 - dx - width),
    top,
    bottom: -52,
  });
});

test('a delayed sample keeps the upward reach until the title is proven at the top', async () => {
  const pending: Parameters<Measure>[0][] = [];
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(callback => {
      pending.push(callback);
    });
  const settle = (y: number) =>
    act(() => {
      pending.splice(0).forEach(callback => callback(0, y, 960, 66));
    });
  await render(<Scene />);
  // Laid out 30pt below the content top, before the native sample arrives.
  await layout(30);
  expect(material()).toHaveStyle({ top: 0, end: -84, bottom: -40 });
  await settle(54);
  expect(material()).toHaveStyle({ top: 0, end: -84, bottom: -40 });
  // Moved to the top: still no upward reach until that is measured.
  await layout(0);
  expect(material()).toHaveStyle({ top: 0, end: -84 });
  await settle(24);
  expect(material()).toHaveStyle({ top: -24, end: -84, bottom: -40 });
});

/** The parent restyles itself while its memoized title commits nothing. */
function MemoizedScene() {
  const [offset, setOffset] = useState(0);
  const title = useMemo(
    () => (
      <TitleBlurSurface
        testID="host"
        materialFrameTestID="material"
        initialHeight={66}
        reach={40}
        solidBottomInset={40}
      >
        <View />
      </TitleBlurSurface>
    ),
    [],
  );
  return (
    <NavigationContentFrameContext.Provider value={frame}>
      <Pressable testID="move" onPress={() => setOffset(value => 30 - value)} />
      <View style={{ marginTop: offset }}>{title}</View>
    </NavigationContentFrameContext.Provider>
  );
}

test('a parent-only move with no commit on the title is followed within one resample', async () => {
  jest.useFakeTimers();
  try {
    await render(<MemoizedScene />);
    await layout(0);
    expect(material()).toHaveStyle({ top: -24, end: -84 });
    sample.y = 54;
    await fireEvent.press(screen.getByTestId('move'));
    await act(() => jest.advanceTimersByTime(titleBlurResampleMs));
    expect(material()).toHaveStyle({ top: 0, end: -84, bottom: -40 });
    sample.y = 24;
    await fireEvent.press(screen.getByTestId('move'));
    await act(() => jest.advanceTimersByTime(titleBlurResampleMs));
    expect(material()).toHaveStyle({ top: -24, end: -84, bottom: -40 });
    expect(screen.getAllByTestId('material', hidden)).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});
