import { fireEvent, screen } from '@testing-library/react-native';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';

const unsafeCompactBlocker = { x: 113, y: 40, width: 278, height: 125 };

/** The exact native geometry fixtures for the mounted Diet route matrix. */
export async function reportDietFloatingGeometry(width: number) {
  if (width === 951 || width === 765 || width === 391) {
    // Both measured Duo fixtures have no admitted side rail.
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          ...openGeometry,
          hasHinge: width !== 391,
          navigationSide: 'bottom',
          navigationFrame: { x: 0, y: 603, width, height: 52 },
          ...(width === 391
            ? {
                windowBounds: { x: 0, y: 0, width, height: 669 },
                safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
                reservedRegions: [
                  {
                    ...openGeometry.reservedRegions[2],
                    frame: unsafeCompactBlocker,
                  },
                ],
              }
            : width === 765
              ? {
                  windowBounds: { x: 0, y: 0, width, height: 936 },
                  navigationFrame: { x: 0, y: 870, width, height: 52 },
                  safeAreaInsets: {
                    top: 59,
                    right: 0,
                    bottom: 34,
                    left: 0,
                  },
                  reservedRegions: [],
                }
              : { systemTopBarFrame: { x: 0, y: 0, width, height: 42 } }),
        },
      },
    );
  }
  if (width === 320 || width === 390) {
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          windowBounds: { x: 0, y: 0, width, height: 760 },
          safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
          reservedRegionsSupported: false,
          reservedRegions: [],
          hasHinge: false,
        },
      },
    );
  }
}
