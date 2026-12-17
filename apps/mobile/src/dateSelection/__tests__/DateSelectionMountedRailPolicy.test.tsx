import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { DateSelectionSheet } from '../DateSelectionSheet';
import { sent } from '../testSupport/dateSelectionLanguages';

test.each(['left', 'right'] as const)('date sheet %s payload requires the actual mounted rail', async side => {
  const result = jest.fn();
  await render(<NavigationGeometryProvider>
    <DateSelectionSheet request={{ id: 1, date: '2035-06-04' }} onResult={result} />
  </NavigationGeometryProvider>);
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', { includeHiddenElements: true });
  const wide = {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: side === 'left' ? 84 : 0 },
    reservedRegionsSupported: true, reservedRegions: [], hasHinge: true,
  };
  const emit = (nativeEvent: object) => fireEvent(sensor, 'geometryChange', { nativeEvent });
  await emit(wide);
  expect(sent().rail).toBeNull();
  const measured = { ...wide, navigationSide: side, navigationFrame: {
    x: side === 'left' ? 16 : 816, y: 42, width: 48, height: 670,
  } };
  await emit(measured);
  expect(sent().rail).toMatchObject({ side, windowWidth: 880, windowHeight: 760 });
  await emit({ ...measured, hingeObservationPending: true });
  expect(sent().rail).toBeNull();
  await emit({ ...measured, navigationFrame: { ...measured.navigationFrame, x: 400 } });
  expect(sent().rail).toBeNull();
  await emit({ ...measured, hasHinge: false });
  expect(sent().rail).toBeNull();
  expect(result).not.toHaveBeenCalled();
});
