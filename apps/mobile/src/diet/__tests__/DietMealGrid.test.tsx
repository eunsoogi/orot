import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { DietMealGrid } from '../DietMealGrid';

const windowFrame = { x: 0, y: 0, width: 1000, height: 700 };
const dimensions = { width: 1000, height: 700, scale: 3, fontScale: 1 };
const native =
  jest.requireActual<typeof import('react-native')>('react-native');
let windowSize: jest.SpiedFunction<typeof native.useWindowDimensions>;

beforeEach(() => {
  windowSize = jest
    .spyOn(native, 'useWindowDimensions')
    .mockReturnValue(dimensions);
});

afterEach(() => windowSize.mockRestore());

function grid(count: number, lane?: NavigationContentFrame) {
  return (
    <NavigationGeometryProvider>
      <NavigationContentFrameContext.Provider value={lane ?? null}>
        <DietMealGrid>
          {Array.from({ length: count }, (_, index) => (
            <Text key={index}>{`식사 ${index + 1}`}</Text>
          ))}
        </DietMealGrid>
      </NavigationContentFrameContext.Provider>
    </NavigationGeometryProvider>
  );
}

const layout = (width: number) =>
  fireEvent(screen.getByTestId('diet-meals'), 'layout', {
    nativeEvent: { layout: { width } },
  });

const cells = () => screen.getAllByTestId('diet-meal-grid-cell');

test('uses one measured column on a narrow screen and two evenly sized cards on a wide screen', async () => {
  const view = await render(grid(3));
  await layout(320);
  expect(cells()).toHaveLength(3);
  for (const cell of cells()) expect(cell).toHaveStyle({ width: 320 });

  await layout(960);
  expect(screen.getByTestId('diet-meals-grid')).toHaveStyle({ width: 896 });
  for (const cell of cells()) {
    expect(cell).toHaveStyle({ width: 440, maxWidth: 440 });
  }
  expect(cells()[2]).toHaveTextContent('식사 3');

  // Use a lane where a two-column card is visibly narrower than the 440pt cap.
  await layout(800);
  for (const count of [1, 2, 3, 1]) {
    await view.rerender(grid(count));
    expect(screen.getByTestId('diet-meals-grid')).toHaveStyle({ width: 800 });
    expect(cells()).toHaveLength(count);
    for (const cell of cells()) expect(cell).toHaveStyle({ width: 392 });
  }
  await layout(320);
  expect(cells()).toHaveLength(1);
  expect(cells()[0]).toHaveStyle({ width: 320 });
});

test('caps stale width at the navigation lane and switches to one column at large text scale', async () => {
  const view = await render(grid(3));
  await layout(720);
  for (const cell of cells()) expect(cell).toHaveStyle({ width: 352 });

  const lane: NavigationContentFrame = {
    windowFrame,
    viewportFrame: windowFrame,
    side: 'right',
    availableContentFrame: { x: 20, y: 0, width: 560, height: 700 },
    navigationFrame: null,
    reservedRegions: [],
  };
  await view.rerender(grid(1, lane));
  expect(screen.getByTestId('diet-meals-grid')).toHaveStyle({ width: 440 });
  await layout(520);
  for (const cell of cells()) expect(cell).toHaveStyle({ width: 440 });

  windowSize.mockReturnValue({ ...dimensions, fontScale: 3.12 });
  await view.rerender(grid(1));
  await layout(720);
  expect(screen.getByTestId('diet-meals-grid')).toHaveStyle({ width: 440 });
  expect(cells()[0]).toHaveStyle({ width: 440 });
});

test('confines the cards to one usable region when a hinge divides the measured body', async () => {
  await render(grid(3));
  await layout(960);
  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: {
      windowBounds: windowFrame,
      safeAreaInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [
        {
          id: 'fold',
          kind: 'division',
          frame: { x: 470, y: 0, width: 20, height: 700 },
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          isActive: true,
        },
      ],
    },
  });
  expect(screen.getByTestId('diet-meals-grid')).toHaveStyle({
    width: 440,
    marginLeft: 470,
  });
  for (const cell of cells()) expect(cell).toHaveStyle({ width: 440 });
});
