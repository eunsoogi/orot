import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { HealthKitSyncFeatureState } from '../healthkit/syncProgress';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { settingsSubsectionStyles } from './SettingsSubsection';

/** The status is a distinct readable node; grouping it must not absorb the row's actions. */
export function SettingsRecentSyncRow({
  id,
  title,
  state,
  children,
  last = false,
}: {
  readonly id: string;
  readonly title: string;
  readonly state: HealthKitSyncFeatureState;
  readonly children?: ReactNode;
  readonly last?: boolean;
}) {
  const label = t(`settings.syncStatus.featureState.${state}`);
  const color =
    state === 'complete'
      ? appColors.green
      : state === 'retryable'
        ? appColors.danger
        : state === 'running'
          ? appColors.warning
          : appColors.secondary;
  return (
    <View
      style={[
        Boolean(children) && styles.rowWithBody,
        !last && settingsSubsectionStyles.separator,
      ]}
      testID={id}
    >
      <View
        accessible
        accessibilityLabel={`${title}, ${label}`}
        accessibilityState={{ busy: state === 'running' }}
        style={[settingsSubsectionStyles.row, styles.rowHeader]}
        testID={`${id}-status`}
      >
        <Text style={[settingsSubsectionStyles.rowTitle, styles.title]}>
          {title}
        </Text>
        <View
          style={styles.badge}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {state === 'running' ? (
            <ActivityIndicator size="small" color={color} />
          ) : (
            <AppSymbol
              color={color}
              size={15}
              name={
                state === 'complete'
                  ? 'checkmark.circle.fill'
                  : state === 'retryable'
                    ? 'xmark.circle.fill'
                    : 'minus.circle'
              }
            />
          )}
          <Text style={{ color }}>{label}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  rowWithBody: { paddingBottom: appSpacing.sm },
  rowHeader: {
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  badge: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: appSpacing.tight,
  },
  title: { flexShrink: 1 },
});
