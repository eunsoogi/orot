import { useState, type ReactNode } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { settingsPageInsets } from '../layout/settingsPagePresentation';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { NavigationRouteFloatingHeaderHost } from '../navigation/NavigationRouteFloatingHeader';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { createNavigationHeaderScroll } from '../navigation/createNavigationHeaderScroll';
import styles from './appointmentsStyles';

type Props = {
  readonly heading: ReactNode;
  readonly active: boolean;
  readonly fullNavigationLane: boolean;
  readonly children: (title: ReactNode) => ReactNode;
};

/** The existing list/editor ScrollView remains the only viewport and resets on its existing key. */
export function AppointmentPageScroll(props: Props) {
  const [scroll] = useState(createNavigationHeaderScroll);
  return (
    <NavigationRouteFloatingHeaderHost scroll={scroll}>
      <AppointmentScrollBody {...props} onScroll={scroll.onScroll} />
    </NavigationRouteFloatingHeaderHost>
  );
}

function AppointmentScrollBody({
  heading,
  active,
  fullNavigationLane,
  children,
  onScroll,
}: Props & Pick<ScrollViewProps, 'onScroll'>) {
  const inset = settingsPageInsets(useNavigationContentInset());
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth: active && fullNavigationLane ? undefined : 0,
    trailingPadding: inset.paddingRight,
  });
  const { paddingTop, paddingLeft, paddingRight } = inset;
  const titleInsets = { paddingTop, paddingLeft, paddingRight };
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled: active,
    gap: appSpacing.lg,
    insets: titleInsets,
  });
  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        inset,
        hosted && styles.hostedBody,
        edge.contentStyle,
      ]}
      {...edge.indicatorProps}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      onScroll={onScroll}
      scrollEventThrottle={16}
      style={[styles.scroll, edge.scrollViewStyle]}
      testID="appointments-scroll"
    >
      {children(hosted ? null : heading)}
    </ScrollView>
  );
}
