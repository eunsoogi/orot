import { Pressable, StyleSheet } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export function TodayMealsAction({
  add = false,
  compact = false,
  onPress,
}: {
  readonly add?: boolean;
  readonly compact?: boolean;
  readonly onPress: () => void;
}) {
  const title = t(add ? 'diet.overview.add' : 'diet.overview.open');
  const color = add ? appColors.onPrimary : appColors.primaryText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={[
        styles.button,
        add && styles.add,
        add && compact && styles.addCompact,
      ]}
      testID={add ? 'overview-today-meals-add' : 'overview-today-meals-open'}
    >
      {add ? <AppSymbol name="plus" color={color} /> : null}
      <AppText style={[appTypography.bodyStrong, styles.label, { color }]}>
        {title}
      </AppText>
      {add ? null : <AppSymbol name="chevron.forward" color={color} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
    gap: appSpacing.sm,
  },
  label: { textAlign: 'center', flexShrink: 1 },
  add: {
    alignSelf: 'stretch',
    minHeight: 48,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primaryAction,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  addCompact: { alignSelf: 'flex-end', flexShrink: 0 },
});
