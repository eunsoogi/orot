import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useFloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import { TitlePositionContext } from '../../layout/floatingSettingsInset';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { useFloatingComposerInset } from '../../ragConversation/FloatingComposerSurface';

/** The profile stays over its own top band and the composer keeps its original
 * end clearance. A report title below the profile moves with its height. */
export function OverviewConversationScroll({
  children,
  ownsBottom,
}: {
  readonly children: ReactNode;
  readonly ownsBottom: boolean;
}) {
  const profile = useFloatingIdentityInset();
  const composer = useFloatingComposerInset();
  return (
    <TitlePositionContext.Provider value={profile}>
      <NavigationRouteScrollView ownedBottomGap={ownsBottom ? 8 : undefined}>
        <View
          accessible={false}
          style={{ height: profile }}
          testID="overview-profile-top-clearance"
        />
        {children}
        <View
          accessible={false}
          testID="overview-composer-end-clearance"
          style={{ height: composer }}
        />
      </NavigationRouteScrollView>
    </TitlePositionContext.Provider>
  );
}
