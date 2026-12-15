import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';

export function dividedAppointmentGeometry(
  noInsets: NavigationGeometryPayload['safeAreaInsets'],
): NavigationGeometryPayload {
  return {
    windowBounds: { x: 0, y: 0, width: 1080, height: 800 },
    safeAreaInsets: noInsets,
    reservedRegionsSupported: true,
    reservedRegions: [
      {
        id: 'display-division',
        kind: 'division',
        frame: { x: 500, y: 0, width: 20, height: 800 },
        margins: noInsets,
        isActive: true,
      },
      {
        id: 'navigation-rail',
        kind: 'occlusion',
        frame: { x: 1020, y: 0, width: 60, height: 800 },
        margins: noInsets,
        isActive: true,
      },
    ],
  };
}
