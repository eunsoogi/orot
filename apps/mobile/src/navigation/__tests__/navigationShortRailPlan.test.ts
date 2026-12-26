import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import {
  observedNavigationSide,
  observedAttachedShortNavigationEdge,
} from '../navigationDuoGeometry';
import { navigationShortRailPlan } from '../navigationShortRailPlan';

const axis = { x: 320, y: 0, width: 48, height: 440 };
const viewport = { x: 0, y: 0, width: 400, height: 440 };
const controls = [
  { id: 'back' },
  { id: 'overview', rootTab: true },
  { id: 'records', rootTab: true },
  { id: 'page:delete' },
];
const input = {
  axis,
  viewport,
  top: 0,
  end: 440,
  occupied: [{ x: 318, y: 0, width: 80, height: 310 }],
  controls,
  gap: 8,
};

describe('short physical rail planning', () => {
  it('keeps the proven side and every direct action in original order', () => {
    const plan = navigationShortRailPlan(input);
    expect(plan?.clip).toEqual({ ...axis, y: 310, height: 130 });
    expect(plan?.pages).toEqual([
      ['back', 'overview'],
      ['records', 'page:delete'],
    ]);
  });

  it('does not admit a target where the side or visible interval cannot hold it', () => {
    expect(navigationShortRailPlan({ ...input, end: 353 })).toBeUndefined();
    expect(
      navigationShortRailPlan({
        ...input,
        viewport: { ...viewport, width: 350 },
      }),
    ).toBeUndefined();
  });

  it('keeps a 44-point target directly reachable in a one-action aperture', () => {
    const plan = navigationShortRailPlan({ ...input, end: 354 });
    expect(plan?.pages).toEqual(controls.map(action => [action.id]));
  });
});

describe('positive mounted short rail geometry', () => {
  const payload = {
    windowBounds: { x: 0, y: 0, width: 400, height: 440 },
    viewportBounds: { x: 0, y: 0, width: 400, height: 440 },
    safeAreaInsets: { left: 0, right: 0, top: 0, bottom: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    attachedRailReceipt: 'febb4723-bc1a-45a1-abc8-7d08a25425fd',
    navigationSide: 'right' as const,
    navigationWidth: 48,
    navigationFrame: { x: 340, y: 310, width: 48, height: 44 },
  };

  it.each([44, 45, 47])(
    'retains positively mounted %d-point pages, not a first short contour',
    height => {
      const reading = {
        ...payload,
        navigationFrame: { ...payload.navigationFrame, height },
      };
      const snapshot = createNavigationGeometrySnapshot(reading)!;
      expect(observedNavigationSide(snapshot)).toBeUndefined();
      expect(observedAttachedShortNavigationEdge(snapshot)).toBe('right');
      const paged = createNavigationGeometrySnapshot({
        ...reading,
        attachedRailIsPaged: true,
      })!;
      expect(observedNavigationSide(paged)).toBe('right');
      const clipped = createNavigationGeometrySnapshot({
        ...reading,
        attachedRailIsPaged: true,
        viewportBounds: { ...payload.viewportBounds, width: 360 },
      })!;
      expect(observedNavigationSide(clipped)).toBeUndefined();
    },
  );

  it('requires the attached native receipt and a complete target', () => {
    expect(
      createNavigationGeometrySnapshot({
        ...payload,
        attachedRailIsPaged: true,
        attachedRailReceipt: undefined,
      }),
    ).toBeNull();
    const tooShort = createNavigationGeometrySnapshot({
      ...payload,
      attachedRailIsPaged: true,
      navigationFrame: { ...payload.navigationFrame, height: 43 },
    })!;
    expect(observedNavigationSide(tooShort)).toBeUndefined();
  });
});
