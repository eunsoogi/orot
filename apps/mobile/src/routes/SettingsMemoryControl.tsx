import { StyleSheet, Switch, View } from 'react-native';
import { AppText } from '../layout/AppText';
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
        ) : null}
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
