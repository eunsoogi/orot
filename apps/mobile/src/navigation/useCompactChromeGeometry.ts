import { I18nManager } from 'react-native';
import type { RegisteredHeaderLane } from './navigationRegisteredHeaderLane';
import {
  fitHostedActions,
  floatingSettingsOffset,
} from './navigationCompactTopOcclusion';
export {
  compactTopExtra,
  floatingSettingsOffset,
} from './navigationCompactTopOcclusion';
import type { EdgeInsets } from 'react-native-safe-area-context';
import {
  navigationActionPlacement,
  navigationPageActionPlacement,
} from './navigationDuoGeometry';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import type { NavigationRootLayout } from './navigationRootLayout';
import {
  floatingSettingsGap,
  floatingSettingsTarget,
  floatingSettingsTrailingGutter,
  type NavigationCompactChrome,
} from './NavigationTopChrome';
import { useFloatingSettingsTitle } from './useFloatingSettingsTitle';

export function useCompactChromeGeometry(
  compact: NavigationCompactChrome | undefined,
  layout: NavigationRootLayout,
  geometry: NavigationGeometrySnapshot | null,
  physical: NavigationGeometryRect | undefined,
  consumed: EdgeInsets | null,
  safeArea: EdgeInsets | null,
  header: RegisteredHeaderLane | undefined,
) {
  // A retained physical rail owns all actions regardless of its remaining height.
  const ownsTop = Boolean(
    compact &&
    !(layout.placement === 'right' && layout.physicalRail) &&
    navigationPageActionPlacement(geometry, layout.placement, 'all') ===
      'header',
  );
  // An ordinary iPhone keeps the existing native/route gesture and Escape
  // ownership. Only a Duo without its physical rail may float its former Back.
  const compactBackGesture = Boolean(
    compact &&
    !(layout.placement === 'right' && layout.physicalRail) &&
    navigationActionPlacement(geometry) === 'header',
  );
  const pages = compact?.pages ?? [];
  const topBack = compactBackGesture ? undefined : compact?.back;
  const topActions = topBack ? [topBack, ...pages] : pages;
  const frameTop = consumed?.top ?? safeArea?.top ?? 0;
  const title = useFloatingSettingsTitle(
    compact?.settings ? (compact.settingsPageKey ?? 'root') : undefined,
    physical,
    frameTop,
  );
  const settingsTop =
    title.center === undefined
      ? floatingSettingsGap
      : Math.max(0, title.center - frameTop - floatingSettingsTarget / 2);
  const lane = physical;
  const bounds = compact?.settings && lane && geometry;
  const settingsOffset =
    bounds && lane ? floatingSettingsOffset(lane, bounds, settingsTop) : 0;
  const insetOffset =
    bounds && lane
      ? Math.max(settingsOffset, floatingSettingsOffset(lane, bounds))
      : settingsOffset;
  const gearGutter = floatingSettingsTrailingGutter + settingsOffset;
  const gear =
    bounds && lane
      ? {
          x:
            I18nManager.isRTL && I18nManager.doLeftAndRightSwapInRTL
              ? lane.x + gearGutter
              : lane.x + lane.width - gearGutter - floatingSettingsTarget,
          y: lane.y + settingsTop,
          width: floatingSettingsTarget,
          height: floatingSettingsTarget,
        }
      : undefined;
  // A route's own title/body measurement, not available viewport height,
  // is the witness for floating actions.
  let hosted =
    ownsTop && lane && geometry && header && topActions.length
      ? fitHostedActions(lane, geometry, header, topActions.length, gear)
      : undefined;
  const hostedBack = Boolean(hosted && topBack);
  // A short but proven top band may page the same direct task controls. Back
  // remains on its original native surface rather than disappearing on other pages.
  // Its
  // measured aperture never grows, and a zero-fit band grants nothing.
  if (!hosted && ownsTop && lane && geometry && header) {
    for (let count = pages.length; count > 0; count--) {
      const fit = fitHostedActions(lane, geometry, header, count, gear);
      if (!fit) continue;
      hosted = { ...fit, pageSize: count };
      break;
    }
  }
  const commit = hosted
    ? navigationDirectCommitPlan({
        actions: pages,
        directBottom: pages,
        railCapacity: 0,
        canUseRail: false,
      })
    : null;
  // Until a top surface claims these IDs, preserve their existing route dock.
  const topPages = hosted ? (hostedBack ? topActions : pages) : [];
  return {
    hosted,
    settingsPlacement: { offset: settingsOffset, top: settingsTop },
    floatingSettings: {
      viewport: title.viewport,
      measureTitle: title.measureTitle,
      clearBelow: compact?.settings
        ? Math.max(
            0,
            settingsTop + floatingSettingsTarget + floatingSettingsGap,
          )
        : undefined,
      inset: compact?.settings
        ? floatingSettingsTarget +
          floatingSettingsGap +
          floatingSettingsTrailingGutter +
          insetOffset
        : 0,
    },
    topPages,
    chrome: {
      moveSettings: Boolean(compact),
      directCount: hosted ? 0 : null,
      awaitingTopAperture: ownsTop && pages.length > 0 && !hosted,
      commit,
      // Ordinary phones suppress discrete Back in every dock. A Duo hands
      // its native Back off only to an actual non-paged floating owner.
      hideBack: compactBackGesture || hostedBack,
      compactBackGesture,
    },
    frame: {
      position: 'absolute' as const,
      zIndex: 2,
      top: frameTop,
      left: consumed?.left ?? safeArea?.left ?? 0,
      right: consumed?.right ?? safeArea?.right ?? 0,
    },
  };
}
