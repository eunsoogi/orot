import type { NavigationContentFrame } from '../src/navigation/navigationContentFrame';

// Keep each scenario's own viewport height while using the same rail and occlusion.
export function rightRailFrame(
  viewport: NavigationContentFrame['windowFrame'],
): NavigationContentFrame {
  return {
    side: 'right',
    windowFrame: viewport,
    viewportFrame: viewport,
    availableContentFrame: { ...viewport, width: 382 },
    reservedRegions: [
      {
        kind: 'occlusion',
        id: 'system-edge',
        frame: { ...viewport, x: 382, width: 84, height: 90 },
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
        isActive: true,
      },
    ],
    navigationFrame: { x: 406, y: 90, width: 48, height: 270 },
  };
}
