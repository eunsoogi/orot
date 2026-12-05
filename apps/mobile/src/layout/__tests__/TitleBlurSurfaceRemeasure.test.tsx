import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { TitleBlurSurface } from '../TitleBlurSurface';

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
