import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { t } from '../i18n';
import type { DietMenuFindState } from './useDietMenuFind';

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
}: MealFoodPhotoOption) {
  const [showReason, setShowReason] = useState(false);
  const usable = hasPhotos && state.status === 'available';
  return (
    <View style={styles.root} testID="diet-meal-photo-ai">
      <AppButton
        accessibilityState={usable ? undefined : { expanded: showReason }}
        disabled={disabled}
        onPress={() => {
          if (usable) onFind();
          else setShowReason(value => !value);
        }}
        testID="diet-meal-ai-menu"
        title={t('diet.detail.photoMenuOptions')}
        size="compact"
        variant="secondary"
      />
      {showReason && !usable ? (
        <>
          <Text
            accessibilityLiveRegion="polite"
            style={appTypography.footnote}
            testID="diet-menu-find-hint"
          >
            {t(
              !hasPhotos
                ? 'diet.detail.photoMenuNeedsPhoto'
                : state.status === 'checking'
                  ? 'diet.detail.photoMenuChecking'
                  : state.status === 'unselected'
                    ? 'diet.menuFind.unselected'
                    : 'diet.menuFind.unsupported',
            )}
          </Text>
          {hasPhotos && state.status !== 'checking' ? (
            <AppButton
              disabled={disabled}
              onPress={onSettings}
              testID="diet-menu-open-model-settings"
              title={t('diet.menuFind.openModelSettings')}
              size="compact"
              variant="text"
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ root: { alignItems: 'flex-start' } });
