import { Pressable, StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { t } from '../i18n';
import { AccentCheckboxIndicator } from '../layout/CheckboxIndicator';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontWeights, appTypography } from '../layout/appTypography';

export interface RecordSyncChoiceItem {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly testID: string;
  readonly onToggle: () => void;
}

/**
 * Shared one-line checkbox card for onboarding sync choices (both Health app
 * categories and the Calendar events row). Selection is shown by shape and
 * checkbox state, not by color alone.
 */
export function RecordSyncChoiceList({
  items,
  disabled,
}: {
  readonly items: readonly RecordSyncChoiceItem[];
  readonly disabled: boolean;
}) {
  return (
    <View style={styles.card}>
      {items.map((item, index) => (
        <View key={item.id}>
          {index > 0 ? <View style={styles.divider} /> : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={item.label}
            accessibilityState={{ checked: item.checked, disabled }}
            disabled={disabled}
            onPress={item.onToggle}
            style={styles.row}
            testID={item.testID}
          >
            <AppText style={styles.rowTitle}>{item.label}</AppText>
            <View
              style={styles.symbol}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <AccentCheckboxIndicator
                checked={item.checked}
                compact
                disabled={disabled}
              />
            </View>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** One-line checkbox rows for Health app categories in onboarding. */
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
  const items: RecordSyncChoiceItem[] = features.map(feature => ({
    id: feature,
    label: t(`healthkit.unifiedImport.feature.${feature}`),
    checked: selected.has(feature),
    testID: `onboarding-sync-feature-${feature}`,
    onToggle: () => onToggle(feature),
  }));
  return <RecordSyncChoiceList items={items} disabled={disabled} />;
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
