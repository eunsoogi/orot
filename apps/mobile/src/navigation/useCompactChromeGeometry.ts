import type { NavigationContentFrame } from './navigationContentFrame';
import { useContext } from 'react';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { hasNavigationDuoGeometry } from './navigationDuoGeometry';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import { navigationRailPresentation } from './navigationRailPresentation';
import type { NavigationRootLayout } from './navigationRootLayout';
import {
  navigationTopChromePlan,
  type NavigationCompactChrome,
} from './NavigationTopChrome';
import { DockedKeyboardContext } from './useDockedKeyboardPadding';

export function useCompactChromeGeometry(
  compact: NavigationCompactChrome | undefined,
  layout: NavigationRootLayout,
  geometry: NavigationGeometrySnapshot | null,
  physical: NavigationGeometryRect | undefined,
  fallbackWidth: number | undefined,
  consumed: EdgeInsets | null,
  safeArea: EdgeInsets | null,
) {
  const keyboard = useContext(DockedKeyboardContext);
  const directCount = compact
    ? compactRailActionCount(
        layout,
        compact,
        keyboard?.visible ? keyboard.height : 0,
      )
    : 0;
  const plan = navigationTopChromePlan(
    physical?.width ??
      fallbackWidth ??
      Math.max(
        0,
        (compact?.width ?? 0) - (safeArea?.left ?? 0) - (safeArea?.right ?? 0),
      ),
    (compact?.pages.length ?? 0) - directCount,
    Boolean(compact?.settings),
  );
  const extra =
    physical && geometry ? compactTopExtra(physical, plan.height, geometry) : 0;
  return {
    clearance: plan.height + extra,
    chrome: {
      moveSettings: Boolean(compact),
      directCount: compact ? directCount : null,
      hideBack: Boolean(compact && !hasNavigationDuoGeometry(geometry)),
    },
    frame: {
      position: 'absolute' as const,
      zIndex: 2,
      top: (consumed?.top ?? safeArea?.top ?? 0) + extra,
      left: consumed?.left ?? safeArea?.left ?? 0,
      right: consumed?.right ?? safeArea?.right ?? 0,
    },
    plan,
  };
}

export function withNavigationTopClearance(
  frame: NavigationContentFrame | null,
  clearance: number,
) {
  if (!frame || !clearance) return frame;
  const availableContentFrame = frame.availableContentFrame;
  return {
    ...frame,
    preChromeContentTop: frame.preChromeContentTop ?? availableContentFrame.y,
    availableContentFrame: {
      ...availableContentFrame,
      y:
        availableContentFrame.y +
        Math.min(clearance, availableContentFrame.height),
      height: Math.max(0, availableContentFrame.height - clearance),
    },
  };
}

/** Reuses the real rail allocator on measured native geometry before moving any actions. */
export function compactRailActionCount(
  layout: NavigationRootLayout,
  compact: Pick<NavigationCompactChrome, 'settings' | 'hasBack' | 'pages'>,
  keyboardHeight: number,
) {
  const measured = navigationRailPresentation(
    layout,
    keyboardHeight,
    compact.settings,
    Number(compact.hasBack),
    compact.pages.length,
    compact.hasBack,
    compact.pages,
    true,
  );
  return measured.rightLayout
    ? Math.min(compact.pages.length, measured.pageDock.capacity)
    : 0;
}

/** Advance only past active window occlusions that intersect this actual top strip. */
export function compactTopExtra(
  lane: NavigationGeometryRect,
  height: number,
  geometry: NavigationGeometrySnapshot,
) {
  if (!height) return 0;
  let start = lane.y;
  const regions = geometry.reservedRegions
    .filter(
      ({ kind, isActive, frame }) =>
        kind === 'occlusion' &&
        isActive &&
        frame.x < lane.x + lane.width &&
        frame.x + frame.width > lane.x,
    )
    .sort((a, b) => a.frame.y - b.frame.y);
  for (const { frame } of regions) {
    if (frame.y < start + height && frame.y + frame.height > start)
      start = frame.y + frame.height;
  }
  return start - lane.y;
}
