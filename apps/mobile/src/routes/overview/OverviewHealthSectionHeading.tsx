import { type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import type { useOverviewMetrics } from './useOverviewMetrics';

export function OverviewHealthSectionHeading({
  data,
  target,
  onEdit,
  onConnect,
}: {
  readonly data: ReturnType<typeof useOverviewMetrics>;
  readonly target: ComponentProps<typeof Text>['ref'];
  readonly onEdit?: () => void;
  readonly onConnect?: () => void;
}) {
  const canConnect = offersOverviewHealthConnection(data, onConnect);
  const action = canConnect ? onConnect : onEdit;
  const disabled = data.state !== 'ready' || !action;
  return (
    <View style={styles.heading} testID="overview-health-overview-heading">
      <Text
        ref={target}
        accessibilityRole="header"
        style={[styles.title, appTypography.sectionLarge]}
      >
        {t('overview.healthOverview')}
      </Text>
      <Pressable
        accessibilityRole="button"
        testID={
          canConnect ? 'overview-connect-health-data' : 'overview-metrics-edit'
        }
        style={styles.edit}
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={action}
      >
        <Text style={!disabled && { color: appColors.primaryText }}>
          {t(canConnect ? 'overview.connectHealthData' : 'overview.metricEdit')}
        </Text>
      </Pressable>
    </View>
  );
}

export function offersOverviewHealthConnection(
  data: ReturnType<typeof useOverviewMetrics>,
  onConnect?: () => void,
) {
  return (
    Boolean(onConnect) &&
    data.state === 'ready' &&
    !data.quantityTruncated &&
    data.bloodPressureEmpty !== 'truncated' &&
    data.stepsStatus !== 'pending' &&
    Object.keys(data.metrics).length === 0
  );
}

export function OverviewHealthEditAction({
  onEdit,
}: {
  readonly onEdit: () => void;
}) {
  return (
    <View style={footerStyle.container}>
      <Pressable
        accessibilityRole="button"
        testID="overview-metrics-edit"
        style={styles.edit}
        onPress={onEdit}
      >
        <Text style={{ color: appColors.primaryText }}>
          {t('overview.metricEdit')}
        </Text>
      </Pressable>
    </View>
  );
}

const footerStyle = StyleSheet.create({
  container: { alignItems: 'flex-end' },
});
