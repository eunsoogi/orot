import { fireEvent, screen } from '@testing-library/react-native';

/** Deliver the ordinary iPhone's observed negative hinge identity to the active route. */
export async function reportOrdinaryPhoneGeometry(
  windowObservationID?: string,
) {
  const sensor = screen
    .getAllByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    })
    .at(-1);
  if (!sensor)
    throw new Error('Expected the active navigation geometry sensor');
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: {
      windowObservationID,
      windowBounds: { x: 0, y: 0, width: 390, height: 760 },
      safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: false,
    },
  });
}
