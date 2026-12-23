import { useContext, useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
  type ViewStyle,
} from 'react-native';
import {
  FeatureModelCommitHost,
  FeatureModelCommitSurface,
} from './FeatureModelCommitSurface';
import { AdaptiveColumns } from '../../layout/AdaptiveColumns';
import { ProviderSelectionHeading } from './ProviderSelectionHeading';
import { providerSelectionText } from './text';
import { PageHeading } from '../../layout/PageHeading';
import { modelSettingsPageGap } from '../../layout/providerSettingsPresentation';
import { NavigationRouteFloatingHeaderHost } from '../../navigation/NavigationRouteFloatingHeader';
import { useNavigationRegisteredRouteHeading } from '../../navigation/NavigationRegisteredRouteHeading';
import { NavigationCompactChromeContext } from '../../navigation/NavigationTopChrome';
import { createNavigationHeaderScroll } from '../../navigation/createNavigationHeaderScroll';
import { useProviderSelectionScrollLane } from './useProviderSelectionScrollLane';
import { providerSelectionScreenStyles as styles } from './providerSelectionScreenPresentation';
import type { ProviderSelectionScreenProps } from './ProviderSelectionScreenProps';

type Props = Pick<
  ProviderSelectionScreenProps,
  | 'featureSections'
  | 'screenTitle'
  | 'screenIntroduction'
  | 'navigationRouteKey'
  | 'onBack'
> & {
  readonly presentation: NonNullable<
    ProviderSelectionScreenProps['presentation']
  >;
  readonly children: ReactNode;
  readonly overlay: ReactNode;
};

export function ProviderSelectionViewport({
  presentation,
  featureSections,
  screenTitle,
  screenIntroduction,
  navigationRouteKey,
  onBack,
  children,
  overlay,
}: Props) {
  const isSettings = presentation !== 'feature';
  const screen = (
    <ProviderSelectionPage
      presentation={presentation}
      featureSections={featureSections}
      screenTitle={screenTitle}
      screenIntroduction={screenIntroduction}
      navigationRouteKey={navigationRouteKey}
      onBack={onBack}
      overlay={overlay}
    >
      {children}
    </ProviderSelectionPage>
  );
  // Match the Settings content column and use the shell's rail.
  const columns = isSettings ? (
    <AdaptiveColumns primary={screen} testID="settings-provider-columns" />
  ) : (
    screen
  );
  return featureSections ? (
    <FeatureModelCommitHost>{columns}</FeatureModelCommitHost>
  ) : (
    columns
  );
}

/** The real settings scroller lends its existing title only to active registered compact actions. */
function ProviderSelectionPage({
  presentation,
  featureSections,
  screenTitle,
  screenIntroduction,
  navigationRouteKey,
  onBack,
  children,
  overlay,
}: Props) {
  const [scroll] = useState(createNavigationHeaderScroll);
  const isSettings = presentation !== 'feature';
  const { edge, contentStyle, onLayout } = useProviderSelectionScrollLane(
    Boolean(navigationRouteKey) && isSettings,
    isSettings,
  );
  return (
    <View
      style={styles.root}
      testID="provider-selection-scroll-lane"
      onLayout={onLayout}
    >
      <NavigationRouteFloatingHeaderHost scroll={scroll}>
        <ProviderSelectionScrollContent
          presentation={presentation}
          featureSections={featureSections}
          screenTitle={screenTitle}
          screenIntroduction={screenIntroduction}
          navigationRouteKey={navigationRouteKey}
          onBack={onBack}
          contentStyle={contentStyle}
          edge={edge}
          onScroll={scroll.onScroll}
        >
          {children}
        </ProviderSelectionScrollContent>
      </NavigationRouteFloatingHeaderHost>
      {featureSections ? <FeatureModelCommitSurface /> : null}
      {overlay}
    </View>
  );
}

function ProviderSelectionScrollContent({
  presentation,
  featureSections,
  screenTitle,
  screenIntroduction,
  navigationRouteKey,
  onBack,
  children,
  contentStyle,
  edge,
  onScroll,
}: Omit<Props, 'overlay'> &
  Pick<
    ReturnType<typeof useProviderSelectionScrollLane>,
    'contentStyle' | 'edge'
  > &
  Pick<ScrollViewProps, 'onScroll'>) {
  const isSettings = presentation !== 'feature';
  const heading = (
    <PageHeading>{screenTitle ?? providerSelectionText.title}</PageHeading>
  );
  const chrome = useContext(NavigationCompactChromeContext);
  const flattened: ViewStyle = StyleSheet.flatten(contentStyle) ?? {};
  const { paddingTop, paddingLeft, paddingRight, paddingHorizontal } =
    flattened;
  const insets = { paddingTop, paddingLeft, paddingRight, paddingHorizontal };
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled:
      presentation === 'settings-provider' &&
      Boolean(navigationRouteKey) &&
      (chrome.awaitingTopAperture || chrome.directCount === 0),
    gap: modelSettingsPageGap,
    insets,
  });
  return (
    <ScrollView
      {...edge.indicatorProps}
      contentContainerStyle={[contentStyle, hosted && hostedStyle.body]}
      style={[styles.scrollView, edge.scrollViewStyle]}
      onScroll={onScroll}
      scrollEventThrottle={16}
      testID={presentation.replace('feature', 'provider-selection') + '-screen'}
    >
      <ProviderSelectionHeading
        isSettings={isSettings}
        introduction={screenIntroduction}
        hideIntroduction={
          featureSections || presentation === 'settings-accounts'
        }
        settingsHeading={hosted ? null : heading}
        onBack={navigationRouteKey ? undefined : onBack}
      />
      {children}
    </ScrollView>
  );
}
const hostedStyle = StyleSheet.create({ body: { paddingTop: 0 } });
