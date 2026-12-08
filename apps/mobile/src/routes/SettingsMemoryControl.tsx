import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { SettingsInformationButton } from './SettingsInformationButton';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export function SettingsMemoryControl({
  title,
  description,
  testID,
  control,
  children,
}: {
  readonly title: string;
  readonly description: readonly string[];
  readonly testID: string;
  readonly control?: ReactNode;
  readonly children?: ReactNode;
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
        {control}
      </View>
      {children}
    </View>
  );
}
// React Native's iOS Switch sets alignSelf to flex-start, which overrides the row's alignment.
export const settingsMemorySwitchStyle = { alignSelf: 'center' } as const;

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
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
    lineHeight: appLineHeights.callout,
    alignSelf: 'center',
    flex: 1,
  },
});
