import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';

export type OverviewMetricStatusState = 'loading' | 'settled' | 'error';

/** The single status line every At a Glance metric card shows in place of a
 * value or chart. It never reserves chart height or an invisible value row,
 * so an empty card stays as compact as its one sentence. */
export function OverviewMetricStatus({
  metric,
  state,
  message,
}: {
  readonly metric: string;
  readonly state: OverviewMetricStatusState;
  readonly message: string;
}) {
  return (
    <View style={styles.status} testID={`overview-metric-status-${metric}`}>
      {state === 'loading' ? (
        // The sentence below carries the state; the bar is decorative.
        <OverviewReadingSkeleton metric={metric} large />
      ) : null}
      <Text
        style={styles.message}
        testID={`overview-metric-status-${metric}-message`}
      >
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { gap: appSpacing.sm },
  message: { ...appTypography.subhead, color: appColors.secondary },
});
