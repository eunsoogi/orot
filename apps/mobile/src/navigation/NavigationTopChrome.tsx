import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { View } from 'react-native';
import { FloatingTopActionRow } from '../layout/FloatingTopActionRow';
import {
  topActionGap,
  topActionGutter,
  topActionTarget,
} from '../layout/floatingTopActionGeometry';
import type { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import { pageActionDescriptor } from './navigationActionDescriptor';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import { settleNavigationRequest } from './nativeNavigationActions';
import { navigationPageOverflowAction } from './navigationPageOverflowAction';
import { splitPageActions, withMoreAction } from './navigationPinnedAction';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { useBottomActionMenu } from './useBottomActionMenu';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

export type NavigationTopPlacement = {
  /** Upper edge of every button on the line, below the safe top. */
  readonly top: number;
  readonly settingsTrailing: number;
  readonly actionsTrailing: number;
  /** How many buttons the line holds, More included. */
  readonly capacity: number;
};

export interface NavigationCompactChrome {
  readonly settings: boolean;
  readonly settingsPageKey?: string;
  readonly headerOwner?: string;
  readonly pages: readonly NavigationRouteAction[];
  readonly hasBack: boolean;
  readonly width: number;
  readonly renderTop: (
    pages: readonly NavigationRouteAction[],
    placement: NavigationTopPlacement,
  ) => ReactNode;
}

export const floatingSettingsTarget = topActionTarget;
export const floatingSettingsGap = topActionGap;
export const floatingSettingsTrailingGutter = topActionGutter;
export const NavigationCompactChromeContext = createContext({
  moveSettings: false,
  directCount: null as number | null,
  hideBack: false,
  commit: null as ReturnType<typeof navigationDirectCommitPlan> | null,
});

/** Settings and the page's own buttons share one line, one gap and one renderer. */
export function NavigationTopChrome({
  actions,
  settings,
  onSettings,
  placement,
  disabled,
  isCurrent,
  routeKey,
}: {
  readonly actions: readonly NavigationRouteAction[];
  readonly settings?: NavigationGlassAction;
  readonly onSettings: () => void;
  readonly placement: NavigationTopPlacement;
  readonly disabled: boolean;
  readonly isCurrent: () => boolean;
  readonly routeKey: string;
}) {
  const { epoch, isCurrent: windowCurrent } = useContext(
    NavigationWindowActionAttachment,
  );
  // A measured target from the previous UIWindow cannot dispatch into the
  // replacement, even before its fallback has rendered.
  const live = () => isCurrent() && windowCurrent(epoch);
  const split = splitPageActions(actions, placement.capacity);
  const showMore = useBottomActionMenu({
    routeKey,
    presentationKey: JSON.stringify(
      actions.map(action => [action.id, action.registrationRevision]),
    ),
    isPresentationCurrent: live,
    navigation: [],
    pages: actions,
    overflowNavigationIds: [],
    overflowPageIds: split.overflow.map(action => action.id),
    disabled: disabled || !split.overflow.length,
    onNavigation: () => undefined,
  });
  const shown = withMoreAction(split, navigationPageOverflowAction(showMore));
  const descriptors = shown.map(action =>
    pageActionDescriptor(action, disabled),
  );
  const { top } = placement;
  return (
    <View
      pointerEvents="box-none"
      // UIKit must be able to hit every absolute child inside its parent bounds.
      style={{ minHeight: top + floatingSettingsTarget }}
      testID={actions.length ? 'navigation-top-chrome' : undefined}
    >
      {actions.length ? (
        <FloatingTopActionRow
          actions={descriptors}
          onAction={id => {
            const index = descriptors.findIndex(action => action.id === id);
            if (live() && !descriptors[index]?.busy)
              settleNavigationRequest(Promise.resolve(shown[index]?.onPress()));
          }}
          top={top}
          trailing={placement.actionsTrailing}
          testID="navigation-floating-actions"
        />
      ) : null}
      {settings ? (
        <FloatingTopActionRow
          actions={[{ ...settings, neutralSelection: true }]}
          onAction={onSettings}
          top={top}
          trailing={placement.settingsTrailing}
          testID="navigation-floating-settings"
        />
      ) : null}
    </View>
  );
}
