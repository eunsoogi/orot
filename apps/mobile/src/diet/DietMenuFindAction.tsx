import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import type { DietMenuFindState } from './useDietMenuFind';

/**
 * The bottom of the menu area (DESIGN_SPEC 5.4): "{받는 곳}로 메뉴 찾기" when the selected
 * model can see photos, otherwise one quiet line with "모델 설정 열기". Nothing pops up.
 */
export function DietMenuFindAction({
  state,
  disabled,
  onFind,
  onOpenModelSettings,
}: {
  readonly state: DietMenuFindState;
  /** Busy, the menu is full, or the meal has no photo. */
  readonly disabled: boolean;
  readonly onFind: () => void;
  readonly onOpenModelSettings: () => void;
}) {
  if (state.status === 'checking') return null;
  if (state.status === 'available')
    return (
      <AppButton
        disabled={disabled}
        leadingContent={
          <AppSymbol name="sparkles" size={16} color={appColors.primaryText} />
        }
        onPress={onFind}
        size="compact"
        testID="diet-meal-ai-menu"
        title={t('diet.menuFind.action', { provider: state.providerName })}
        variant="secondary"
      />
    );
  return (
    <View style={styles.hint} testID="diet-menu-find-hint">
      <Text style={styles.text}>
        {state.status === 'unselected'
          ? t('diet.menuFind.unselected')
          : t('diet.menuFind.unsupported')}
      </Text>
      <AppButton
        onPress={onOpenModelSettings}
        size="compact"
        testID="diet-menu-open-model-settings"
        title={t('diet.menuFind.openModelSettings')}
        variant="text"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hint: {
    alignItems: 'flex-start',
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
    gap: appSpacing.xs,
    padding: appSpacing.md,
  },
  text: { color: appColors.secondary, fontSize: appFontSizes.subhead },
});
