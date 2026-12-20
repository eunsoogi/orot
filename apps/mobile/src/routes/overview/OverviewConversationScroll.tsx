import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useFloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import {
  NavigationFloatingHeaderLeadingInScroll,
  NavigationRouteFloatingHeaderLeading,
} from '../../navigation/NavigationRouteFloatingHeader';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { useFloatingComposerInset } from '../../ragConversation/FloatingComposerSurface';

/** The profile stays over its own top band and the composer keeps its original
 * end clearance. When Daily lends its title, take the existing profile band
 * with it instead of leaving it behind underneath the absolute actions. */
export function OverviewConversationScroll({
  children,
  ownsBottom,
  canHostHeading,
}: {
  readonly children: ReactNode;
  readonly ownsBottom: boolean;
  readonly canHostHeading: boolean;
}) {
  const profile = useFloatingIdentityInset();
  const composer = useFloatingComposerInset();
  return (
    <NavigationRouteFloatingHeaderLeading.Provider
      value={{
        canHost: canHostHeading && profile > 0,
        height: profile,
        content: (
          <View
            accessible={false}
            style={{ height: profile }}
            testID="overview-profile-top-clearance"
          />
        ),
      }}
    >
      <NavigationRouteScrollView ownedBottomGap={ownsBottom ? 8 : undefined}>
        <NavigationFloatingHeaderLeadingInScroll />
        {children}
        <View
          accessible={false}
          testID="overview-composer-end-clearance"
          style={{ height: composer }}
        />
      </NavigationRouteScrollView>
    </NavigationRouteFloatingHeaderLeading.Provider>
  );
}
