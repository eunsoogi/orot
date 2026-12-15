import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Chip colors for a menu name the AI filled in; editing the name makes it the person's own. */
export const mealMenuAiChip = {
  backgroundColor: appColors.purpleSoft,
} as const;

/**
 * The "AI" mark of a menu name found from photos (DESIGN_SPEC 5.3). Decorative: the row's
 * own label says "AI가 찾은 메뉴" for VoiceOver.
 */
export function MealMenuAiBadge({
  label = true,
  testID,
}: {
  /** False shows the sparkles only, for the compact list card chip. */
  readonly label?: boolean;
  readonly testID?: string;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={label ? [styles.badge, mealMenuAiChip] : undefined}
      testID={testID}
    >
      <AppSymbol name="sparkles" size={13} color={appColors.purple} />
      {label ? <Text style={styles.text}>{t('diet.menu.aiBadge')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: appRadii.full,
    flexDirection: 'row',
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.xs,
  },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
});
