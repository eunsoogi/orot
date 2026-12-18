import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
      navigationWidth: 48,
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
    await emit({
      ...measured,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
    });
    expect(sent().rail).toMatchObject({ side });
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

test('an owned date presentation retains unchanged pending placement but a new request cannot inherit it', async () => {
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
  });
  await measure({ ...measured, hingeObservationPending: true });
  expect(sent().rail).toMatchObject({
    side: 'right',
  });
  const anchor = () =>
    screen.getByTestId('date-selection-sheet-anchor', {
      includeHiddenElements: true,
    });
  const originalAnchor = anchor();
  const previous = originalAnchor.props.onResult;
  await tree.rerender(subject(2));
  expect(anchor()).toBe(originalAnchor);
  expect(sent().rail).toBeNull();
  await act(() => previous({ nativeEvent: { id: 1, date: '2035-06-07' } }));
  await fireEvent(anchor(), 'result', {
    nativeEvent: { id: 1, date: '2035-06-07' },
  });
  await fireEvent(anchor(), 'result', {
    nativeEvent: { id: 3, date: '2035-06-07' },
  });
  expect(onResult).not.toHaveBeenCalled();
  await fireEvent(anchor(), 'result', {
    nativeEvent: { id: 2, date: '2035-06-08' },
  });
  expect(onResult).toHaveBeenCalledWith({ date: '2035-06-08' });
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
  });
});

test('the native calendar keeps its admitted axis through keyboard release, not across requests', async () => {
  const result = jest.fn();
  const dateRequest = (id: number) => (
    <NavigationGeometryProvider>
      <DateSelectionSheet
        request={{ id, date: '2035-06-04' }}
        onResult={result}
      />
    </NavigationGeometryProvider>
  );
  const view = await render(dateRequest(1));
  const sensor = () =>
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
  const report = (nativeEvent: object) =>
    fireEvent(sensor(), 'geometryChange', { nativeEvent });
  const full = {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    windowObservationID: '22486980-d496-40a3-86e8-4cfe1674a462',
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    navigationSide: 'right',
    navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
    attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea408',
  };
  await report(full);
  expect(sent().rail).toMatchObject({ side: 'right' });
  const clipped = {
    ...full,
    viewportBounds: { ...full.windowBounds, height: 132 },
    dockedKeyboardFrame: { x: 0, y: 132, width: 880, height: 628 },
    navigationFrame: undefined,
    attachedRailReceipt: undefined,
  };
  await report(clipped);
  expect(sent().rail).toMatchObject({ side: 'right' });
  await report({ ...clipped, dockedKeyboardFrame: undefined });
  expect(sent().rail).toMatchObject({ side: 'right' });
  const anchor = () =>
    screen.getByTestId('date-selection-sheet-anchor', {
      includeHiddenElements: true,
    });
  const stale = anchor().props.onResult;
  await view.rerender(dateRequest(2));
  expect(sent().rail).toBeNull();
  await act(() => stale({ nativeEvent: { id: 1, date: '2035-06-07' } }));
  expect(result).not.toHaveBeenCalled();
  await report(full);
  expect(sent().rail).toMatchObject({ side: 'right' });
  await fireEvent(anchor(), 'result', {
    nativeEvent: { id: 2, date: '2035-06-08' },
  });
  expect(result).toHaveBeenCalledTimes(1);
  expect(result).toHaveBeenCalledWith({ date: '2035-06-08' });
});
