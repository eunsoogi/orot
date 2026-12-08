import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { dietUndoNavigationAction } from './useDietDuoSidebar';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export { DIET_UNDO_MS } from './dietUndo';

/**
 * "식사를 지웠어요." with "실행 취소" (SPEC 10.1, DESIGN_SPEC area 4.2). The undo also sits
 * in the bottom navigation actions, so it stays in view when the deleted meal was far down
 * the list. The period itself runs in the session (`dietUndo`), not in this view.
 */
export function DietUndoBar({
  mealId,
  onUndo,
  registerNavigationAction = true,
}: {
  readonly mealId: string;
  readonly onUndo: () => void;
  readonly registerNavigationAction?: boolean;
}) {
  // A live region is Android only; VoiceOver hears each new deletion through an announcement.
  // Announce once per deletion, even when effects run again for the same meal.
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (announced.current === mealId) return;
    announced.current = mealId;
    AccessibilityInfo.announceForAccessibility(t('diet.undoAccessibility'));
  }, [mealId]);
  // On the Duo rail the home registers undo itself, ahead of "사진 추가" (#3246).
  useNavigationRouteActions(
    [dietUndoNavigationAction(onUndo)],
    registerNavigationAction,
  );
  return (
    <View
      accessibilityLiveRegion="polite"
      style={styles.bar}
      testID="diet-undo-bar"
    >
      <Text accessibilityRole="alert" style={styles.text}>
        {t('diet.deleted')}
      </Text>
      <AppButton
        onPress={onUndo}
        size="compact"
        testID="diet-undo"
        title={t('diet.undo')}
        variant="text"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    backgroundColor: appColors.surface,
    borderRadius: appRadii.control,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    paddingLeft: appSpacing.lg,
    paddingRight: appSpacing.xs,
  },
  text: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.callout,
  },
});
