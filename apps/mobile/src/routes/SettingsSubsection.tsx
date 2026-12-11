import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appFontWeights } from '../layout/appTypography';
import { settingsListColors } from './settingsListColors';

/** Places subsection headings outside cards, aligned with the Settings content edge. */
export function SettingsSubsection({
  children,
  title,
  testID,
}: {
  readonly children: ReactNode;
  readonly title: string;
  readonly testID?: string;
}) {
  return (
    <View style={settingsSubsectionStyles.section} testID={testID}>
      <Text accessibilityRole="header" style={settingsSubsectionStyles.heading}>
        {title}
      </Text>
      {children}
    </View>
  );
}

export const settingsSubsectionStyles = StyleSheet.create({
  section: { gap: appSpacing.md, minWidth: 0 },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: appFontWeights.semibold,
  },
  card: {
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.card,
    paddingHorizontal: appSpacing.lg,
  },
  row: {
    minHeight: 48,
    gap: appSpacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  // Settings separators appear only between adjacent rows.
  separator: {
    borderBottomColor: settingsListColors.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: appFontWeights.regular,
    minWidth: 0,
  },
});
