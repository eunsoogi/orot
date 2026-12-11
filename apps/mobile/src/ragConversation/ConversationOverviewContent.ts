import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import { createContext, type ReactNode } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

/** Only the canonical At a Glance root supplies the dashboard to its Conversation owner. */
export const ConversationOverviewContent = createContext<{
  readonly body: ReactNode;
  readonly dedicatedReportAnalysis?: boolean;
  readonly isOwnOverviewAnalysisCover?: () => boolean;
  readonly openReportAnalysis?: (
    kind: 'possibilities' | 'health-summary',
  ) => void;
  readonly reportAnalysisVisible?: boolean;
  readonly setReportAnalysisVisible?: (visible: boolean) => void;
  readonly ownership?: NavigationRouteOwnership;
} | null>(null);

/** A retained dashboard is still mounted when the Records or Settings tab is selected. */
export const ConversationOverviewVisibility = createContext(true);

/** The Overview dock omits the separate footer without changing other composers. */
export const OverviewComposerOmitsFooter = createContext(false);

/** A pending photo at large text sizes shares the Overview dock with the empty editor. */
export const OverviewComposerCompactPlaceholder = createContext(false);

/** A visual separation above a docked keyboard; this is not another safe-area inset. */
export const OverviewComposerKeyboardGap = createContext(0);
export const overviewKeyboardVisualGap = 4;

/** Keep the gap when the native keyboard touches a fully resized host as well as when it overlaps. */
export function isOverviewKeyboardAtContentBottom(
  frame: NavigationGeometryRect | undefined,
  keyboard: NavigationGeometryRect | undefined,
): boolean {
  if (
    !frame ||
    !keyboard ||
    frame.width <= 0 ||
    frame.height <= 0 ||
    keyboard.width <= 0 ||
    keyboard.height <= 0
  )
    return false;
  const bottom = frame.y + frame.height;
  return (
    frame.x < keyboard.x + keyboard.width &&
    keyboard.x < frame.x + frame.width &&
    keyboard.y < bottom + 1 &&
    keyboard.y + keyboard.height > frame.y
  );
}
