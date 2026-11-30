import { createContext, type ReactNode } from 'react';
import { View } from 'react-native';
import { overviewMetricStyles as styles } from './overviewMetricStyles';

export const OverviewReportInGridCard = createContext(false);

/** Share the chart card geometry while report bodies retain their own controls and content. */
export function OverviewReportGridCard({
  children,
  testID,
  width,
}: {
  readonly children: ReactNode;
  readonly testID: string;
  readonly width: number | '100%';
}) {
  return (
    <View
      style={[styles.card, styles.widgetShell, styles.gridCard, { width }]}
      testID={testID}
    >
      <OverviewReportInGridCard.Provider value>
        {children}
      </OverviewReportInGridCard.Provider>
    </View>
  );
}
