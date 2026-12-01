import { View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { overviewMetricStyles as styles } from './overviewMetricStyles';

/** Chart and artifact cards share one title row; their bodies remain independent. */
export function OverviewWidgetHeading({
  title,
  symbol,
  heading,
  testID,
}: {
  readonly title: string;
  readonly symbol?: string;
  readonly heading?: boolean;
  readonly testID?: string;
}) {
  return (
    <View style={styles.metricHeading} testID={testID}>
      {symbol ? (
        <View
          style={styles.metricIcon}
          testID={testID ? `${testID}-icon` : undefined}
        >
          <AppSymbol name={symbol} color={appColors.secondary} />
        </View>
      ) : null}
      <AppText
        accessibilityRole={heading ? 'header' : undefined}
        style={styles.widgetTitle}
      >
        {title}
      </AppText>
    </View>
  );
}
