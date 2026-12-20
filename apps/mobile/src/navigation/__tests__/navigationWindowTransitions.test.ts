import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../navigationGeometry';
import { resolveNavigationRootLayout } from '../navigationRootLayout';
import { resolveNavigationContentFrame } from '../navigationContentFrame';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import { openGeometry } from '../testSupport/navigationOpenGeometry';

// Synthetic window inputs exercise publication order; these are not observed
// Duo multitasking dimensions or a policy for choosing its system-side edge.
const right: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 600, height: 800 },
  safeAreaInsets: { top: 0, left: 0, right: 84, bottom: 34 },
  reservedRegionsSupported: true,
  reservedRegions: [],
  hasHinge: true,
  navigationSide: 'right',
  navigationWidth: 48,
  navigationFrame: { x: 534, y: 240, width: 48, height: 276 },
};
const left: NavigationGeometryPayload = {
  ...right,
  safeAreaInsets: { ...right.safeAreaInsets, left: 84, right: 0 },
  navigationSide: 'left',
  navigationFrame: { x: 18, y: 240, width: 48, height: 276 },
};

function resolve(payload: NavigationGeometryPayload) {
  const geometry = createNavigationGeometrySnapshot(payload);
  const candidate = resolveNavigationRootLayout(geometry);
  return {
    candidate,
    shared: resolveNavigationContentFrame(geometry, candidate),
  };
}

test('retains actual measured controls until a new native side arrives, then releases the former lane', () => {
  expect(resolve(right).shared).toMatchObject({
    side: 'right',
    availableContentFrame: { x: 0, width: 516 },
  });
  const pending = resolve({
    ...left,
    navigationSide: right.navigationSide,
    navigationFrame: right.navigationFrame,
  });
  expect(pending.candidate).toMatchObject({ placement: 'right' });
  // A candidate alone cannot prove that mounted controls have moved. Preserve
  // their measurement instead of claiming a new frame from safe-area inputs.
  expect(pending.shared).toMatchObject({
    side: 'right',
    navigationFrame: right.navigationFrame,
    availableContentFrame: { x: 84, width: 444 },
  });
  expect(resolve(left).shared).toMatchObject({
    side: 'left',
    navigationFrame: left.navigationFrame,
    availableContentFrame: { x: 84, width: 516 },
  });
  expect(resolve(right).shared).toMatchObject({
    side: 'right',
    navigationFrame: right.navigationFrame,
    availableContentFrame: { x: 0, width: 516 },
  });
});

test('honors a freshly measured bottom fallback before returning to a side rail', () => {
  const fallback = resolve({
    ...left,
    navigationSide: 'bottom',
    navigationWidth: undefined,
    navigationFrame: { x: 100, y: 450, width: 480, height: 48 },
  });
  expect(fallback.candidate).toEqual({
    placement: 'bottom',
    reservedRightWidth: 0,
  });
  expect(fallback.shared).toMatchObject({
    side: 'bottom',
    availableContentFrame: { x: 84, width: 516 },
  });
  expect(resolve(right).shared?.side).toBe('right');
});

test('uses a new window size and viewport without retaining an opposite inset', () => {
  const narrowed = resolve({
    ...left,
    windowBounds: { x: 0, y: 0, width: 500, height: 800 },
    viewportBounds: { x: 0, y: 0, width: 500, height: 460 },
  });
  expect(narrowed.shared?.availableContentFrame).toEqual({
    x: 84,
    y: 0,
    width: 416,
    height: 460,
  });
  expect(resolve(right).shared?.availableContentFrame).toEqual({
    x: 0,
    y: 0,
    width: 516,
    height: 766,
  });
});

test('moves the observed split lane only after a fresh native side and releases it on return', () => {
  // The pre-repair right toolbar is an actual observation. The following left
  // measurement models the repair's publication contract without claiming a native run.
  const previousFrame = { x: 409, y: 12, width: 48, height: 611 };
  const pending = resolve({
    ...leftSplitGeometry,
    navigationSide: 'right',
    navigationFrame: previousFrame,
    navigationWidth: 48,
  });
  expect(pending.candidate).toMatchObject({ placement: 'right' });
  expect(pending.shared).toMatchObject({
    side: 'right',
    navigationFrame: previousFrame,
    availableContentFrame: { x: 0, width: 397 },
  });
  expect(
    resolve({
      ...leftSplitGeometry,
      navigationSide: 'left',
      navigationFrame: { ...previousFrame, x: 12 },
      navigationWidth: 48,
    }).shared,
  ).toMatchObject({
    side: 'left',
    availableContentFrame: { x: 72, width: 397 },
  });
  expect(
    resolve({ ...openGeometry, navigationSide: 'right' }).shared,
  ).toMatchObject({
    side: 'right',
    availableContentFrame: { x: 0, width: 867 },
  });
});
