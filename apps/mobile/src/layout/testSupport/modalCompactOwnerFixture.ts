import { act, fireEvent, screen } from '@testing-library/react-native';
type NativeTestNode = ReturnType<typeof screen.getByTestId>;

/** A stale button cannot borrow either the detached owner or the later compact owner. */
export async function observeModalCompactAfterDetach(
  sensor: NativeTestNode,
  windowObservationID: string,
  findClose: () => NativeTestNode | null,
) {
  const current = findClose();
  if (!current) throw Error('Expected the measured modal Close.');
  const stale = current.props.onPress;
  expect(typeof stale).toBe('function');
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: { windowDetached: windowObservationID },
  });
  const detachedTop = Boolean(findClose());
  await act(async () => stale());
  const window = { x: 0, y: 0, width: 390, height: 760 };
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: {
      windowObservationID: '7abd5416-9e71-4ac9-8af9-bd73f5442f9f',
      windowBounds: window,
      viewportBounds: window,
      safeAreaInsets: { top: 34, bottom: 16, left: 0, right: 0 },
      hasHinge: false,
      reservedRegionsSupported: true,
      reservedRegions: [],
    },
  });
  const compact = findClose();
  if (!compact) throw Error('A proved compact window still needs its Close.');
  expect(compact).toBeEnabled();
  return { detachedTop, compact };
}
