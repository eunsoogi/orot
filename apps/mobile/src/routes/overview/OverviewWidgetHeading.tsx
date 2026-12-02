import { View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { TitleBadgeLine } from '../../layout/TitleBadgeLine';
import { appColors } from '../../layout/appColors';
import { overviewMetricStyles as styles } from './overviewMetricStyles';

/** Chart and artifact cards share one title row; their bodies remain independent. */
export function OverviewWidgetHeading({
  title,
  symbol,
  heading,
  testID,
  badge,
}: {
  readonly title: string;
  readonly symbol?: string;
  readonly heading?: boolean;
  readonly testID?: string;
  readonly badge?: string;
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
      <TitleBadgeLine badge={badge}>
        <AppText
          accessibilityRole={heading ? 'header' : undefined}
          style={styles.widgetTitle}
        >
          {title}
        </AppText>
      </TitleBadgeLine>
    </View>
  );
}
