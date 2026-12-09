import { Pressable, StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontWeights, appTypography } from '../layout/appTypography';

/**
 * One-line checkbox rows for onboarding. Settings keeps its two-line rows with
 * an on/off status; here the summary above the card replaces that status so
 * nine rows fit in less height. Selection is shown by shape and by the
 * checkbox state, not by color alone.
 */
export function RecordSyncFeatureList({
  features,
  selected,
  disabled,
  onToggle,
}: {
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly selected: ReadonlySet<HealthKitAutoSyncFeature>;
  readonly disabled: boolean;
  readonly onToggle: (feature: HealthKitAutoSyncFeature) => void;
}) {
  return (
    <View style={styles.card}>
      {features.map((feature, index) => {
        const checked = selected.has(feature);
        return (
          <View key={feature}>
            {index > 0 ? <View style={styles.divider} /> : null}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={t(
                `healthkit.unifiedImport.feature.${feature}`,
              )}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => onToggle(feature)}
              style={styles.row}
              testID={`onboarding-sync-feature-${feature}`}
            >
              <AppText style={styles.rowTitle}>
                {t(`healthkit.unifiedImport.feature.${feature}`)}
              </AppText>
              <View
                style={styles.symbol}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <AppSymbol
                  size={20}
                  color={checked ? appColors.primary : appColors.secondary}
                  name={checked ? 'checkmark.circle.fill' : 'circle'}
                />
              </View>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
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
    minHeight: 48,
    paddingVertical: appSpacing.md,
  },
  rowTitle: {
    ...appTypography.callout,
    fontWeight: appFontWeights.medium,
    color: appColors.text,
    flex: 1,
    minWidth: 0,
  },
  symbol: { flexShrink: 0 },
});
