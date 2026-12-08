import { Pressable, StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

const availableFeatures: readonly HealthKitAutoSyncFeature[] = [
  'medications',
  'bloodPressure',
  'sleep',
  'heartRate',
  'restingHeartRate',
  'walkingHeartRateAverage',
  'steps',
  'bodyMass',
  'workouts',
];

/** Renders compact category choices while leaving saved state with the settings route. */
export function HealthDataFeatureSelection({
  selected,
  disabled,
  onToggle,
}: {
  readonly selected: ReadonlySet<HealthKitAutoSyncFeature>;
  readonly disabled: boolean;
  readonly onToggle: (feature: HealthKitAutoSyncFeature) => void;
}) {
  return (
    <View style={styles.card}>
      {availableFeatures.map((feature, index) => (
        <View key={feature}>
          {index > 0 ? <View style={styles.divider} /> : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{
              checked: selected.has(feature),
              disabled,
            }}
            disabled={disabled}
            onPress={() => onToggle(feature)}
            style={styles.row}
            testID={`health-data-feature-${feature}`}
          >
            <View style={styles.label}>
              <Text style={styles.rowTitle}>
                {t(`healthkit.unifiedImport.feature.${feature}`)}
              </Text>
              <Text
                style={styles.rowStatus}
                testID={`health-data-feature-status-${feature}`}
              >
                {selected.has(feature)
                  ? t('settings.healthData.autoSyncEnabled')
                  : t('settings.healthData.autoSyncDisabled')}
              </Text>
            </View>
            <AppSymbol
              color={
                selected.has(feature) ? appColors.primary : appColors.secondary
              }
              name={selected.has(feature) ? 'checkmark.circle.fill' : 'circle'}
            />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.card,
    borderWidth: 0,
    overflow: 'hidden',
    paddingHorizontal: appSpacing.lg,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: appColors.border,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    minHeight: 68,
    paddingVertical: appSpacing.compact,
  },
  label: { flex: 1, gap: appSpacing.xs, minWidth: 0 },
  rowTitle: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '500',
  },
  rowStatus: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
  },
});
