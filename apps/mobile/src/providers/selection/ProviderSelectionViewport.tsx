import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import {
  FeatureModelCommitHost,
  FeatureModelCommitSurface,
} from './FeatureModelCommitSurface';
import { AdaptiveColumns } from '../../layout/AdaptiveColumns';
import { ProviderSelectionHeading } from './ProviderSelectionHeading';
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
  const { edge, contentStyle, onLayout } = useProviderSelectionScrollLane(
    Boolean(navigationRouteKey) && isSettings,
    isSettings,
  );
  const screen = (
    <View
      style={styles.root}
      testID="provider-selection-scroll-lane"
      onLayout={onLayout}
    >
      <ScrollView
        {...edge.indicatorProps}
        contentContainerStyle={contentStyle}
        style={[styles.scrollView, edge.scrollViewStyle]}
        testID={
          presentation.replace('feature', 'provider-selection') + '-screen'
        }
      >
        <ProviderSelectionHeading
          isSettings={isSettings}
          introduction={screenIntroduction}
          hideIntroduction={
            featureSections || presentation === 'settings-accounts'
          }
          title={screenTitle}
          onBack={navigationRouteKey ? undefined : onBack}
        />
        {children}
      </ScrollView>
      {featureSections ? <FeatureModelCommitSurface /> : null}
      {overlay}
    </View>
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
