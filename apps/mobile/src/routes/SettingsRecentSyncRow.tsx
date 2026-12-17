import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { HealthKitSyncFeatureState } from '../healthkit/syncProgress';
import { t } from '../i18n';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { SettingsListRowFrame } from './SettingsListRowFrame';
import { settingsSubsectionStyles } from './SettingsSubsection';

/** The status is a distinct readable node; grouping it must not absorb the row's actions. */
export function SettingsRecentSyncRow({
  id,
  title,
  state,
  children,
  selection,
  last = false,
}: {
  readonly id: string;
  readonly title: string;
  readonly state: HealthKitSyncFeatureState | 'disabled';
  readonly children?: ReactNode;
  readonly selection?: {
    readonly id: string;
    readonly checked: boolean;
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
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
  const statusProps = {
    accessible: true,
    accessibilityLabel: `${title}, ${label}`,
    accessibilityState: { busy: state === 'running' },
    testID: `${id}-status`,
  };
  const statusContent = (
    <>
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
        <Text style={[styles.badgeText, { color }]}>{label}</Text>
      </View>
    </>
  );

  return (
    <View testID={id}>
      <SettingsListRowFrame
        last={last}
        footer={children ? <View style={styles.footer}>{children}</View> : null}
        {...(!selection ? statusProps : {})}
      >
        {selection ? (
          <>
            <Pressable
              accessibilityLabel={title}
              accessibilityHint={t(
                selection.checked
                  ? 'settings.healthData.autoSyncEnabled'
                  : 'settings.healthData.autoSyncDisabled',
              )}
              accessibilityRole="checkbox"
              accessibilityState={{
                checked: selection.checked,
                disabled: selection.disabled,
              }}
              disabled={selection.disabled}
              onPress={selection.onPress}
              style={styles.checkbox}
              testID={selection.id}
            >
              <CheckboxIndicator
                checked={selection.checked}
                disabled={selection.disabled}
                color={appColors.primary}
              />
            </Pressable>
            <View {...statusProps} style={styles.statusContent}>
              {statusContent}
            </View>
          </>
        ) : (
          statusContent
        )}
      </SettingsListRowFrame>
    </View>
  );
}

const styles = StyleSheet.create({
  checkbox: { minWidth: 44, minHeight: 44 },
  footer: { paddingBottom: appSpacing.sm },
  statusContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  badge: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: appSpacing.tight,
  },
  badgeText: { flexShrink: 1 },
  title: { flex: 1 },
});
