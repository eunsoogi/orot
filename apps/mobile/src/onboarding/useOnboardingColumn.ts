import { useMemo } from 'react';
import { I18nManager, type ViewStyle } from 'react-native';
import { resolveAdaptiveColumns } from '../layout/adaptiveColumnsPlan';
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
  if (plan.leadingInset <= 0.5 && plan.primaryWidth >= plan.contentWidth - 0.5)
    return null;
  const width = Math.min(ONBOARDING_COLUMN_WIDTH, plan.primaryWidth);
  const physicalLeft = plan.leadingInset + (plan.primaryWidth - width) / 2;
  return {
    width,
    alignSelf: 'flex-start',
    marginStart: rtl ? plan.contentWidth - physicalLeft - width : physicalLeft,
  };
}

/** Column placement for a first-run step inside the overlay's geometry provider. */
export function useOnboardingColumn(): ViewStyle | null {
  const geometry = useNavigationGeometry();
  return useMemo(() => onboardingColumnPlacement(geometry), [geometry]);
}
