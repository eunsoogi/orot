import { useContext } from 'react';
import { useWindowDimensions } from 'react-native';
import { type NavigationGeometryInsets } from './navigationGeometryContracts';
import {
  topActionCapacity,
  topActionLine,
  topActionRun,
  topActionTitle,
} from '../layout/floatingTopActionGeometry';
import {
  floatingActionsOffset,
  floatingSettingsOffset,
} from './navigationCompactTopOcclusion';
export { floatingSettingsOffset } from './navigationCompactTopOcclusion';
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
  consumed: NavigationGeometryInsets | null,
  safeArea: NavigationGeometryInsets | null,
) {
  const { fontScale } = useWindowDimensions();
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
  // The buttons lie over the content and never take height from it.
  const commit = compactPageOwner
    ? navigationDirectCommitPlan({
        actions: pages,
        directBottom: pages,
        railCapacity: 0,
        canUseRail: false,
      })
    : null;
  const frameTop = consumed?.top ?? safeArea?.top ?? 0;
  const title = useFloatingSettingsTitle(
    compact?.settings ? (compact.settingsPageKey ?? 'root') : undefined,
    physical,
    frameTop,
  );
  // Settings alone follows the title of its page. A row of buttons is on the
  // line that Settings has beside a one-line root title, whatever the title of
  // this page is; such a title itself only settles the last pixel.
  const line = topActionLine(fontScale);
  const measured =
    title.center === undefined ? undefined : title.center - frameTop;
  const center = !inline.length
    ? measured
    : measured !== undefined && Math.abs(measured - line) < 1
      ? measured
      : line;
  const top =
    center === undefined
      ? floatingSettingsGap
      : Math.max(0, center - floatingSettingsTarget / 2);
  const lane = physical && geometry ? physical : undefined;
  const settingsOffset =
    compact?.settings && lane && geometry
      ? floatingSettingsOffset(lane, geometry, top)
      : 0;
  const insetOffset =
    compact?.settings && lane && geometry
      ? Math.max(settingsOffset, floatingSettingsOffset(lane, geometry))
      : settingsOffset;
  const settingsReserve = compact?.settings
    ? floatingSettingsTarget + floatingSettingsGap + settingsOffset
    : 0;
  const offsetFor = (count: number) =>
    lane && geometry && count
      ? floatingActionsOffset(
          lane,
          geometry,
          top,
          topActionRun(count),
          settingsReserve,
        )
      : 0;
  const width =
    physical?.width ??
    fallbackWidth ??
    Math.max(
      0,
      (compact?.width ?? 0) - (safeArea?.left ?? 0) - (safeArea?.right ?? 0),
    );
  const capacity = topActionCapacity(
    width,
    settingsReserve + offsetFor(inline.length),
  );
  const shown = Math.min(inline.length, capacity);
  const actionsReserve = settingsReserve + offsetFor(shown);
  return {
    placement: {
      top,
      settingsTrailing: floatingSettingsTrailingGutter + settingsOffset,
      actionsTrailing: floatingSettingsTrailingGutter + actionsReserve,
      capacity,
    },
    floatingSettings: {
      viewport: title.viewport,
      measureTitle: title.measureTitle,
      clearBelow: compact?.settings
        ? top + floatingSettingsTarget + floatingSettingsGap
        : undefined,
      inset: compact?.settings
        ? floatingSettingsTarget +
          floatingSettingsGap +
          floatingSettingsTrailingGutter +
          insetOffset
        : 0,
      title: inline.length
        ? topActionTitle(width, actionsReserve, shown, fontScale)
        : undefined,
    },
    topPages: inline,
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
