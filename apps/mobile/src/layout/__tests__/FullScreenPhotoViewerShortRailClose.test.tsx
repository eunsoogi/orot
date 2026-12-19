import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../../navigation/NavigationGeometryProvider';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { I18nManager, StyleSheet } from 'react-native';
import {
  close,
  key,
  modalGeometry,
  modalSensor,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

function PhotoAfterPresenterMeasurement({
  uri,
  remove,
}: {
  uri: string;
  remove: () => void;
}) {
  return useNavigationGeometry() ? present(rail('right'), remove, uri) : null;
}

const photoWindowID = '74e9d247-3fa8-48b8-b191-b410e8735380';

async function openPhotoBeforeOwnRail(
  side: 'left' | 'right',
  onDelete: () => void,
) {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const base = modalGeometry(side);
  const measured = {
    ...base,
    windowObservationID: photoWindowID,
    navigationWidth: 48,
    viewportBounds: base.windowBounds,
  };
  const contour = measured.navigationFrame;
  if (!contour) throw new Error('Missing fixture rail');
  const subject = (uri: string) => (
    <NavigationGeometryProvider>
      <PhotoAfterPresenterMeasurement uri={uri} remove={onDelete} />
    </NavigationGeometryProvider>
  );
  const photo = await render(subject('file:///synthetic-first.jpg'));
  const parent = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  await fireEvent(parent, 'geometryChange', { nativeEvent: measured });
  const modal = screen.getByTestId(key);
  expect(modal.props.presentationStyle).toBe('overFullScreen');
  expect(screen.queryByTestId(key + '-close')).toBeNull();
  return {
    photo,
    subject,
    measured,
    short: { ...measured, navigationFrame: { ...contour, height: 48 } },
  };
}

test.each(['left', 'right'] as const)(
  'offers one safe Close, not a destructive action, for a first short %s photo rail',
  async side => {
    const remove = jest.fn();
    const { measured, short } = await openPhotoBeforeOwnRail(side, remove);
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    const zoom = screen.getByTestId(key + '-zoom');
    await emit(short);

    const controls = screen.getByTestId(key + '-controls');
    const button = within(controls).getByRole('button', { name: '사진 닫기' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByTestId(key + '-close-surface')).toBeNull();
    expect(screen.queryByTestId(key + '-delete')).toBeNull();
    expect(button).toHaveStyle({ width: 44, height: 44 });
    expect(controls).toHaveStyle(
      side === 'left' ? { start: 84, bottom: 16 } : { start: 764, bottom: 16 },
    );
    await fireEvent.press(button);
    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();

    await emit(measured);
    expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
      'layoutMode',
      side,
    );
    expect(screen.getByTestId(key + '-delete')).toBeEnabled();
    expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  },
);

test('measures a free Close above a blocked lower viewport and does not make a hit target when none fits', async () => {
  const { short } = await openPhotoBeforeOwnRail('right', jest.fn());
  const emit = (nativeEvent: object) =>
    fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
  const window = short.windowBounds;
  await emit({
    ...short,
    navigationFrame: { ...short.navigationFrame, y: 115 },
    dockedKeyboardFrame: { ...window, y: 98, height: window.height - 98 },
  });
  const controls = screen.getByTestId(key + '-controls');
  const closeButton = within(controls).getByTestId(key + '-close');
  expect(controls).toHaveStyle({ position: 'absolute', bottom: 662 });
  await fireEvent.press(closeButton);
  expect(close).toHaveBeenCalledTimes(1);
  await emit({
    ...short,
    dockedKeyboardFrame: { ...window, y: 60, height: window.height - 60 },
  });
  expect(screen.queryByTestId(key + '-close')).toBeNull();
  expect(screen.getByTestId(key + '-stage')).toBeVisible();
  await fireEvent(screen.getByTestId(key + '-stage'), 'accessibilityEscape');
  expect(close).toHaveBeenCalledTimes(2);
});

test('retired photo Close cannot fire during batched geometry ABA or after a new photo mount', async () => {
  const { short, photo, subject } = await openPhotoBeforeOwnRail(
    'right',
    jest.fn(),
  );
  const sensor = modalSensor();
  await fireEvent(sensor, 'geometryChange', { nativeEvent: short });
  const opener = () => screen.getByTestId(key + '-close').props.onPress;
  const stale = opener();
  const change = sensor.props.onGeometryChange;
  const rotated = { ...short.windowBounds, width: 760, height: 880 };
  const rotatedReading = {
    ...short,
    windowBounds: rotated,
    viewportBounds: rotated,
    navigationFrame: { ...short.navigationFrame, x: 696 },
  };
  await act(() => {
    change({ nativeEvent: rotatedReading });
    stale();
    change({ nativeEvent: short });
    stale();
  });
  expect(close).not.toHaveBeenCalled();
  await act(stale);
  expect(close).not.toHaveBeenCalled();

  const detached = opener();
  await act(() => {
    change({ nativeEvent: { windowDetached: photoWindowID } });
    detached();
    change({ nativeEvent: short });
    detached();
  });
  await act(detached);
  expect(close).not.toHaveBeenCalled();

  const formerMount = opener();
  await photo.rerender(subject('file:///synthetic-next.jpg'));
  await act(formerMount);
  expect(close).not.toHaveBeenCalled();
  const current = screen.getByTestId(key + '-close');
  await fireEvent.press(current);
  expect(close).toHaveBeenCalledTimes(1);
  expect(StyleSheet.flatten(current.props.style).width).toBe(44);
});

test.each(['left', 'right'] as const)(
  'finds the first short %s photo Close that spans reserved-region partition strips',
  async side => {
    const rtl = jest.replaceProperty(I18nManager, 'isRTL', true);
    try {
      const { short } = await openPhotoBeforeOwnRail(side, jest.fn());
      const window = short.windowBounds;
      const lower = { x: 0, y: 98, width: 880, height: 662 };
      await fireEvent(modalSensor(), 'geometryChange', {
        nativeEvent: {
          ...short,
          navigationFrame: { ...short.navigationFrame, y: 115 },
          dockedKeyboardFrame: lower,
          reservedRegions: [
            {
              id: 'small-native-occlusion',
              kind: 'occlusion',
              frame: { x: 350, y: 60, width: 36, height: 10 },
              margins: { top: 0, left: 0, bottom: 0, right: 0 },
              isActive: true,
            },
          ],
        },
      });
      const controls = screen.getByTestId(key + '-controls');
      const view = StyleSheet.flatten(controls.props.style);
      expect(view.direction).toBe('ltr');
      expect(view.start).toBe(side === 'left' ? 84 : 764);
      expect(window.y + window.height - view.bottom - 44).toBe(54);
      expect(screen.getAllByRole('button')).toHaveLength(1);
      await fireEvent.press(within(controls).getByTestId(key + '-close'));
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      rtl.restore();
    }
  },
);

test('accepts a touching 44 point corridor but never invents a target in 43 points', async () => {
  const { short } = await openPhotoBeforeOwnRail('right', jest.fn());
  const window = short.windowBounds;
  const block = (id: string, x: number, width: number) => ({
    id,
    kind: 'occlusion',
    frame: { x, y: 34, width, height: 64 },
    margins: { top: 0, left: 0, bottom: 0, right: 0 },
    isActive: true,
  });
  const emit = (right: number) =>
    fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: {
        ...short,
        dockedKeyboardFrame: { ...window, y: 98, height: 662 },
        reservedRegions: [
          block('left-of-corridor', 0, 500),
          block('right-of-corridor', right, 880 - right),
        ],
      },
    });
  await emit(544);
  expect(screen.getByTestId(key + '-controls')).toHaveStyle({
    start: 500,
    bottom: 662,
  });
  await emit(543);
  expect(screen.queryByTestId(key + '-close')).toBeNull();
  expect(close).not.toHaveBeenCalled();
});
