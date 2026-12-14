import { StyleSheet, View } from 'react-native';
import { AppSymbol } from './AppSymbol';
import { AppText } from './AppText';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';
import { appRadii } from './appRadii';
import { appFontSizes, appLineHeights } from './appTypography';

/** Expanded Records rows share appearance; each caller still owns the press target and labels. */
export function RecordsEntryActionContent({
  symbol,
  title,
  summary,
}: {
  readonly symbol: string;
  readonly title: string;
  readonly summary: string;
}) {
  const styles = recordsEntryActionStyles;
  return (
    <>
      <View style={styles.icon}>
        <AppSymbol name={symbol} color={appColors.primaryAction} />
      </View>
      <View style={styles.copy}>
        <AppText style={styles.title}>{title}</AppText>
        <AppText style={styles.summary}>{summary}</AppText>
      </View>
      <AppSymbol name="chevron.right" size={16} color={appColors.secondary} />
    </>
  );
}

export const recordsEntryActionStyles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    minHeight: 70,
    minWidth: 0,
    paddingVertical: appSpacing.compact,
  },
  divider: {
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: {
    alignItems: 'center',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.md,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  copy: { flex: 1, gap: appSpacing.xs, minWidth: 0 },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  summary: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
