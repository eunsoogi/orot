import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import { navigationUnfitRailSlot } from '../NavigationUnfitRailEscape';
import type { NavigationContentFrame } from '../navigationContentFrame';

test('a real continuous safe root slot can span native partition strips without crossing a blocker', () => {
  const windowBounds = { x: 0, y: 0, width: 240, height: 104 };
  const area = { x: 0, y: 34, width: 160, height: 70 };
  const blocker = { x: 0, y: 54, width: 20, height: 30 };
  const geometry = createNavigationGeometrySnapshot({
    windowBounds,
    viewportBounds: area,
    safeAreaInsets: { top: 34, right: 0, bottom: 0, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [
      {
        id: 'synthetic-edge-blocker',
        kind: 'occlusion',
        frame: blocker,
        isActive: true,
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    ],
    hasHinge: true,
  })!;
  const frame: NavigationContentFrame = {
    windowFrame: windowBounds,
    viewportFrame: windowBounds,
    availableContentFrame: area,
    reservedRegions: geometry.reservedRegions,
    side: 'left',
    navigationFrame: null,
  };
  // Old per-partition fit would wrongly deny every complete target.
  expect(geometry.usableRegions.every(rect => rect.height < 44)).toBe(true);
  expect(navigationUnfitRailSlot(geometry, frame, 'left', 0)).toEqual({
    left: 20,
    bottom: 0,
  });
  const noFit = { ...frame, availableContentFrame: { ...area, height: 43 } };
  expect(navigationUnfitRailSlot(geometry, noFit, 'left', 0)).toBeUndefined();
});
