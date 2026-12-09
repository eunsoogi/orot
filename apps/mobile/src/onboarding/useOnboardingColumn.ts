import { useMemo } from 'react';
import { I18nManager, type ViewStyle } from 'react-native';
import { resolveAdaptiveColumns } from '../layout/adaptiveColumnsPlan';
import type { SafeAreaHingeEdges } from '../layout/safeAreaHingeEdges';
import {
  REGION_EDGE_TOLERANCE,
  singlePaneRegion,
} from '../layout/singlePaneRegion';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import type { NavigationGeometrySnapshot } from '../navigation/navigationGeometry';

/** Matches `onboardingStyles.content.maxWidth`. */
export const ONBOARDING_COLUMN_WIDTH = 520;

const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Places the first-run column inside the widest single usable region, so on a
 * spanned dual-screen posture no row or button crosses the hinge. Returns null
 * (keep the centered column) before the posture sensor reports and whenever one
 * region already spans the whole readable lane, as on a single screen.
 */
export function onboardingColumnPlacement(
  geometry: NavigationGeometrySnapshot | null,
  rtl: boolean = I18nManager.isRTL,
): ViewStyle | null {
  if (!geometry) return null;
  const viewport = geometry.viewportBounds ?? geometry.windowBounds;
  const { left, right } = geometry.safeAreaInsets;
  // The standalone scroll keeps both physical safe edges outside its column.
  const lane = {
    x: viewport.x + left,
    width: Math.max(0, viewport.width - left - right),
  };
  if (lane.width <= 0) return null;
  // Same single-panel rule as AdaptiveColumns: one full-height region, widest first.
  const plan = resolveAdaptiveColumns({
    windowWidth: viewport.width,
    fontScale: 1,
    systemInsets: noInsets,
    viewportInsets: noInsets,
    measuredBounds: lane,
    safeAreaFrame: geometry.safeAreaFrame,
    usableRegions: geometry.usableRegions,
    hasSecondary: false,
  });
  if (
    plan.leadingInset <= REGION_EDGE_TOLERANCE &&
    plan.primaryWidth >= plan.contentWidth - REGION_EDGE_TOLERANCE
  )
    return null;
  const width = Math.min(ONBOARDING_COLUMN_WIDTH, plan.primaryWidth);
  const physicalLeft = plan.leadingInset + (plan.primaryWidth - width) / 2;
  return {
    width,
    alignSelf: 'flex-start',
    marginStart: rtl ? plan.contentWidth - physicalLeft - width : physicalLeft,
  };
}

/** The pane a first-run overlay keeps, and which of its edges meet the hinge. */
export interface OnboardingPanePlacement {
  readonly style: ViewStyle;
  readonly hingeEdges: SafeAreaHingeEdges;
}

/**
 * Keeps the first-run scroll viewport inside one pane of a horizontal fold, so
 * rows scrolling past the pane edge are clipped instead of crossing the hinge.
 * Returns null (fill the overlay) before the posture sensor reports and when no
 * active division interrupts the viewport vertically, as on a single screen or
 * a side-by-side span, which `onboardingColumnPlacement` already handles.
 */
export function onboardingPanePlacement(
  geometry: NavigationGeometrySnapshot | null,
): OnboardingPanePlacement | null {
  if (!geometry) return null;
  const viewport = geometry.viewportBounds ?? geometry.windowBounds;
  const viewportBottom = viewport.y + viewport.height;
  const folded = geometry.reservedRegions.some(
    ({ kind, isActive, frame }) =>
      kind === 'division' &&
      isActive &&
      frame.y > viewport.y &&
      frame.y + frame.height < viewportBottom &&
      frame.x < viewport.x + viewport.width &&
      frame.x + frame.width > viewport.x,
  );
  if (!folded) return null;
  // Same single-panel order as the conversation fallback.
  const pane = singlePaneRegion(geometry.usableRegions);
  if (!pane) return null;
  const safe = geometry.safeAreaFrame;
  // A pane edge on the safe edge keeps the full overlay edge; the step's own
  // safe area then pads it. Only the hinge-facing edge moves, and that edge
  // takes no device inset.
  const onTop = pane.y <= safe.y + REGION_EDGE_TOLERANCE;
  const onBottom =
    pane.y + pane.height >= safe.y + safe.height - REGION_EDGE_TOLERANCE;
  const top = onTop ? 0 : pane.y - viewport.y;
  const bottom = onBottom ? viewport.height : pane.y + pane.height - viewport.y;
  return {
    style: { flex: 0, marginTop: top, height: Math.max(0, bottom - top) },
    hingeEdges: { top: !onTop, bottom: !onBottom },
  };
}

/** Column placement for a first-run step inside the overlay's geometry provider. */
export function useOnboardingColumn(): ViewStyle | null {
  const geometry = useNavigationGeometry();
  return useMemo(() => onboardingColumnPlacement(geometry), [geometry]);
}

/** Pane placement for the first-run overlay inside its own geometry provider. */
export function useOnboardingPane(): OnboardingPanePlacement | null {
  const geometry = useNavigationGeometry();
  return useMemo(() => onboardingPanePlacement(geometry), [geometry]);
}
