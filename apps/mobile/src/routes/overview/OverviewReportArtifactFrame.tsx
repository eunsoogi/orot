import type { ReactNode } from 'react';
import { View } from 'react-native';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';

/** One analysis frame independent of whether its owner has a readable report. */
export function OverviewReportArtifactFrame({
  children,
  appearance,
  testID,
}: {
  readonly children: ReactNode;
  readonly appearance: 'initialAnalysisPanel' | 'contained' | 'widget';
  readonly testID: string;
}) {
  return (
    <View style={styles[appearance]} testID={testID}>
      {children}
    </View>
  );
}
