import type { NavigationContentFrame } from './navigationContentFrame';
import { useContext } from 'react';
import type { RegisteredHeaderLane } from './navigationRegisteredHeaderLane';
import {
  compactTopExtra,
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
import { destructiveActionLast } from './navigationPinnedAction';
import { navigationRailPresentation } from './navigationRailPresentation';
import type { NavigationRootLayout } from './navigationRootLayout';
import {
  floatingSettingsGap,
  floatingSettingsTarget,
  floatingSettingsTrailingGutter,
  minimumNavigationTopControlWidth,
  navigationTopChromePlan,
  type NavigationCompactChrome,
} from './NavigationTopChrome';
import { useFloatingSettingsTitle } from './useFloatingSettingsTitle';
import { DockedKeyboardContext } from './useDockedKeyboardPadding';

export function useCompactChromeGeometry(
  compact: NavigationCompactChrome | undefined,
  layout: NavigationRootLayout,
  geometry: NavigationGeometrySnapshot | null,
  physical: NavigationGeometryRect | undefined,
  fallbackWidth: number | undefined,
  consumed: EdgeInsets | null,
  safeArea: EdgeInsets | null,
  header: RegisteredHeaderLane | undefined,
) {
  const keyboard = useContext(DockedKeyboardContext);
  const compactPageOwner =
    compact &&
    navigationPageActionPlacement(geometry, layout.placement, 'all') ===
      'header';
  const directCount = compactPageOwner
    ? compactRailActionCount(
        layout,
        compact,
        keyboard?.visible ? keyboard.height : 0,
      )
    : 0;
  const pages = compact?.pages ?? [];
  // A side rail owns registered controls only when admitted. Settings and
  // Back retain their independent behavior.
  const inline = compactPageOwner
    ? destructiveActionLast(pages.slice(directCount))
    : [];
  const width =
    physical?.width ??
    fallbackWidth ??
    Math.max(
      0,
      (compact?.width ?? 0) - (safeArea?.left ?? 0) - (safeArea?.right ?? 0),
    );
  const layoutTop = (length: number) => {
    const plan = navigationTopChromePlan(
      width,
      length,
      Boolean(compact?.settings),
    );
    const extra =
      physical && geometry
        ? compactTopExtra(physical, plan.height, geometry)
        : 0;
    return { plan, extra };
  };
  const proposed = layoutTop(inline.length);
  const hosted =
    physical && geometry && header && inline.length
      ? fitHostedActions(
          physical,
          geometry,
          header,
          inline.length,
          Boolean(compact?.settings),
        )
      : undefined;
  // The Top Strip and the native rail share one commit owner. Keep the same
  // callbacks in the existing fallback until an actual measured lane can fit.
  const topFits =
    Boolean(hosted) ||
    (physical !== undefined &&
      width >= minimumNavigationTopControlWidth &&
      proposed.plan.height + proposed.extra <= physical.height);
  const fitsRailAlone = !inline.some(action => action.directCommit);
  const directBottom = topFits
    ? pages
    : fitsRailAlone
      ? pages.slice(0, directCount)
      : [];
  const commit = compactPageOwner
    ? navigationDirectCommitPlan({
        actions: pages,
        directBottom,
        railCapacity: 0,
        canUseRail: false,
      })
    : null;
  const topPages = commit ? inline.filter(commit.includes) : inline;
  const { plan, extra } = hosted
    ? { plan: proposed.plan, extra: 0 }
    : topPages.length === inline.length
      ? proposed
      : layoutTop(topPages.length);
  const clearance = hosted ? 0 : plan.height + extra;
  const frameTop = (consumed?.top ?? safeArea?.top ?? 0) + extra;
  const title = useFloatingSettingsTitle(
    compact?.settings ? (compact.settingsPageKey ?? 'root') : undefined,
    physical,
    frameTop,
  );
  const settingsTop =
    title.center === undefined
      ? floatingSettingsGap
      : Math.max(0, title.center - frameTop - floatingSettingsTarget / 2);
  const lane = physical && { ...physical, y: physical.y + extra };
  const bounds = compact?.settings && lane && geometry;
  const settingsOffset =
    bounds && lane ? floatingSettingsOffset(lane, bounds, settingsTop) : 0;
  const insetOffset =
    bounds && lane
      ? Math.max(settingsOffset, floatingSettingsOffset(lane, bounds))
      : settingsOffset;
  return {
    clearance,
    hosted,
    settingsPlacement: { offset: settingsOffset, top: settingsTop },
    floatingSettings: {
      viewport: title.viewport,
      measureTitle: title.measureTitle,
      // The route body already starts below measured registered top actions.
      clearBelow: compact?.settings
        ? Math.max(
            0,
            settingsTop +
              floatingSettingsTarget +
              floatingSettingsGap -
              clearance +
              extra,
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
      directCount: compactPageOwner ? directCount : null,
      commit,
      hideBack: Boolean(
        compact &&
        !(layout.placement === 'right' && layout.physicalRail) &&
        navigationActionPlacement(geometry) === 'header',
      ),
    },
    frame: {
      position: 'absolute' as const,
      zIndex: 2,
      top: frameTop,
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
