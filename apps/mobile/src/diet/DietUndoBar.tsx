import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';

/** How long "실행 취소" stays available after a meal is deleted. */
export const DIET_UNDO_MS = 6_000;

/**
 * "식사를 지웠어요." with "실행 취소" (SPEC 10.1). When the period ends the deletion is
 * committed; if the app stops first, the next launch commits it.
 */
export function DietUndoBar({
  mealId,
  onUndo,
  onExpire,
}: {
  readonly mealId: string;
  readonly onUndo: () => void;
  readonly onExpire: () => void;
}) {
  const expire = useRef(onExpire);
  expire.current = onExpire;
  useEffect(() => {
    const timer = setTimeout(() => expire.current(), DIET_UNDO_MS);
    return () => clearTimeout(timer);
  }, [mealId]);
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
    borderRadius: 14,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 4,
  },
  text: { color: appColors.text, flexShrink: 1, fontSize: 15 },
});
