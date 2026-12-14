import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { useAssistantAppearance } from '../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../assistantAppearance/appearance';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { AppText as Text } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { appLocaleTag, t } from '../i18n';
import { koreanSubjectName } from '../i18n/koreanSubjectName';
import type { DietMenuFindState } from './useDietMenuFind';
import { mealFoodStyles } from './mealFoodStyles';

export interface MealFoodPhotoOption {
  disabled: boolean;
  hasPhotos: boolean;
  state: DietMenuFindState;
  onFind(): void;
  onSettings(): void;
}

/** Explicitly request photo analysis; contextual guidance never selects a model. */
export function MealDetailPhotoMenuAction({
  disabled,
  hasPhotos,
  state,
  onFind,
  onSettings,
  searchAction,
}: MealFoodPhotoOption & { readonly searchAction?: ReactNode }) {
  const name = useAssistantAppearance()?.value.name ?? defaultAssistantName;
  const subject = /^ko(?:-|$)/iu.test(appLocaleTag())
    ? koreanSubjectName(name)
    : name;
  const title = t('diet.detail.photoMenuByAssistant', { subject });
  const [showReason, setShowReason] = useState(false);
  const usable = hasPhotos && state.status === 'available';
  return (
    <View style={styles.root} testID="diet-meal-photo-ai">
      <View
        style={[mealFoodStyles.wrap, mealFoodStyles.menuActions]}
        testID="diet-meal-menu-add-actions"
      >
        {searchAction}
        <AppButton
          accessibilityState={usable ? undefined : { expanded: showReason }}
          disabled={disabled}
          onPress={() => {
            if (usable) onFind();
            else setShowReason(value => !value);
          }}
          testID="diet-meal-ai-menu"
          title={title}
          size="compact"
          variant="primary"
        />
      </View>
      {showReason && !usable ? (
        <View style={styles.help} testID="diet-meal-photo-help">
          <Text
            accessibilityLiveRegion="polite"
            style={styles.reason}
            testID="diet-menu-find-hint"
          >
            {t(
              !hasPhotos
                ? 'diet.detail.photoMenuNeedsPhoto'
                : state.status === 'checking'
                  ? 'diet.detail.photoMenuChecking'
                  : state.status === 'unselected'
                    ? 'diet.detail.photoMenuPickModel'
                    : state.status === 'unsupported'
                      ? 'diet.detail.photoMenuUnsupported'
                      : 'diet.detail.photoMenuUnavailable',
            )}
          </Text>
          {hasPhotos && state.status !== 'checking' ? (
            <AppButton
              disabled={disabled}
              onPress={onSettings}
              testID="diet-menu-open-model-settings"
              title={t('diet.detail.photoMenuChangeModel')}
              size="compact"
              variant="text"
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch', gap: appSpacing.sm },
  help: {
    alignSelf: 'stretch',
    alignItems: 'flex-start',
    gap: appSpacing.xs,
  },
  reason: {
    ...appTypography.footnote,
    color: appColors.secondary,
    alignSelf: 'stretch',
  },
});
