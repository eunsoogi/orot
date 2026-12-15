import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appRadii } from '../layout/appRadii';
import { appColors } from '../layout/appColors';
import { SettingsInformationButton } from './SettingsInformationButton';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export function SettingsMemoryControl({
  title,
  description,
  testID,
  value,
  disabled,
  onValueChange,
  onRecover,
  status,
  error,
  unverified = false,
}: {
  readonly title: string;
  readonly description: readonly string[];
  readonly testID: string;
  readonly value: boolean | undefined;
  readonly disabled: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly onRecover?: () => void;
  readonly status?: string;
  readonly error: boolean;
  readonly unverified?: boolean;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.row} testID={`${testID}-row`}>
        <AppText
          accessibilityRole="header"
          style={styles.title}
          testID={`${testID}-title`}
        >
          {title}
        </AppText>
        <SettingsInformationButton
          title={title}
          message={description.join('\n\n')}
          testID={`${testID}-info`}
        />
        {/* Native Switch only supports true/false; never render unknown as OFF. */}
        {value !== undefined ? (
          <Switch
            style={styles.toggle}
            testID={`${testID}-toggle`}
            accessibilityLabel={unverified ? [title, status].join(', ') : title}
            accessibilityState={{ disabled }}
            disabled={disabled}
            value={value}
            onValueChange={next => {
              if (!disabled && next !== value) onValueChange(next);
            }}
          />
        ) : (
          // The switch position stays occupied while the value is unknown. It is only
          // interactive when the owner offers a scoped recovery; otherwise it is a
          // disabled neutral placeholder that announces the true status, never OFF.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              onRecover
                ? `${title}, ${t('settings.memoryRecovery.check')}`
                : [title, status].filter(Boolean).join(', ')
            }
            accessibilityState={{ disabled: disabled || !onRecover }}
            disabled={disabled || !onRecover}
            onPress={onRecover}
            style={styles.recoveryTarget}
            testID={`${testID}-recover`}
          >
            <View
              style={[
                styles.recoveryTrack,
                (disabled || !onRecover) && styles.recoveryTrackDisabled,
              ]}
            >
              <AppSymbol
                name="questionmark"
                color={appColors.secondary}
                size={15}
              />
            </View>
          </Pressable>
        )}
      </View>
      {status ? (
        <AppText
          accessibilityRole={error ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={styles.status}
          testID={`${testID}-status`}
        >
          {status}
        </AppText>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  section: {
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.compact,
    gap: appSpacing.xs,
  },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  // React Native's iOS Switch overrides the row's alignment by default.
  toggle: { alignSelf: 'center' },
  recoveryTarget: { minHeight: 44, minWidth: 51, justifyContent: 'center' },
  recoveryTrack: {
    width: 51,
    height: 31,
    borderRadius: appRadii.full,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recoveryTrackDisabled: { opacity: 0.5 },
  status: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
    lineHeight: appLineHeights.callout,
    alignSelf: 'center',
    flex: 1,
  },
});
