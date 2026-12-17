import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { DateSelectionSheet } from '../DateSelectionSheet';
import { sent } from '../testSupport/dateSelectionLanguages';

test.each(['left', 'right'] as const)(
  'date sheet %s payload requires the actual mounted rail',
  async side => {
    const result = jest.fn();
    await render(
      <NavigationGeometryProvider>
        <DateSelectionSheet
          request={{ id: 1, date: '2035-06-04' }}
          onResult={result}
        />
      </NavigationGeometryProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const wide = {
      windowBounds: { x: 0, y: 0, width: 880, height: 760 },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: true,
    };
    const emit = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    await emit(wide);
    expect(sent().rail).toBeNull();
    const measured = {
      ...wide,
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 16 : 816,
        y: 42,
        width: 48,
        height: 670,
      },
    };
    await emit(measured);
    expect(sent().rail).toMatchObject({
      side,
      windowWidth: 880,
      windowHeight: 760,
    });
    await emit({ ...measured, hingeObservationPending: true });
    expect(sent().rail).toBeNull();
    await emit({
      ...measured,
      navigationFrame: { ...measured.navigationFrame, x: 400 },
    });
    expect(sent().rail).toBeNull();
    await emit({ ...measured, hasHinge: false });
    expect(sent().rail).toBeNull();
    expect(result).not.toHaveBeenCalled();
  },
);

test('an owned date presentation retains one exact pending observation but a new request cannot inherit it', async () => {
  const onResult = jest.fn();
  const subject = (id: number) => (
    <NavigationGeometryProvider>
      <DateSelectionSheet
        request={{ id, date: '2035-06-04' }}
        onResult={onResult}
      />
    </NavigationGeometryProvider>
  );
  const tree = await render(subject(1));
  const measure = (nativeEvent: object) =>
    fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent },
    );
  const measured = {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    navigationSide: 'right',
    navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
    attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea408',
  };
  await measure({ ...measured, hasHinge: true });
  expect(sent().rail).toMatchObject({
    side: 'right',
    authority: '788359e3-eaaa-44b6-adf2-343a921ea408',
  });
  await measure({ ...measured, hingeObservationPending: true });
  expect(sent().rail).toMatchObject({
    side: 'right',
    authority: 'inert:788359e3-eaaa-44b6-adf2-343a921ea408',
  });
  await tree.rerender(subject(2));
  expect(sent().rail).toBeNull();
  expect(onResult).not.toHaveBeenCalled();
});

test('a contained presenter uses the exact physical axis for the native full-window calendar', async () => {
  await render(
    <NavigationGeometryProvider>
      <DateSelectionSheet
        request={{ id: 1, date: '2035-06-04' }}
        onResult={jest.fn()}
      />
    </NavigationGeometryProvider>,
  );
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        windowBounds: { x: 0, y: 0, width: 880, height: 760 },
        viewportBounds: { x: 128, y: 108, width: 590, height: 652 },
        safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge: true,
        navigationSide: 'right',
        navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
      },
    },
  );
  expect(sent().rail).toMatchObject({
    side: 'right',
    windowWidth: 880,
    windowHeight: 760,
    railRightInset: 16,
    authority: 'inert:unproven',
  });
});
