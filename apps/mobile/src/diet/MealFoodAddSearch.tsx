import { Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { MealDetailPhotoMenuAction } from './MealDetailPhotoMenuAction';
import { MealFoodSearchPanel } from './MealFoodSearchPanel';
import type { MealFoodSearchResult } from './mealFoodSearch';
import { mealFoodStyles as styles } from './mealFoodStyles';
import type { DietMenuFindState } from './useDietMenuFind';

export interface MealFoodPhotoOption {
  disabled: boolean;
  state: DietMenuFindState;
  onFind(): void;
  onSettings(): void;
}

/** Keep the search results and viewport mounted while editing one result. */
export function MealFoodAddSearch({
  visible,
  error,
  disabled,
  onChoose,
  onNameOnly,
  onDirect,
  onSources,
  onCustomEdit,
  photoOption,
  close,
}: {
  visible: boolean;
  error: string | null;
  disabled: boolean;
  onChoose(result: MealFoodSearchResult): void;
  onNameOnly(name: string): void;
  onDirect(name: string): void;
  onSources(): void;
  onCustomEdit(result: Extract<MealFoodSearchResult, { kind: 'custom' }>): void;
  photoOption?: MealFoodPhotoOption;
  close(): void;
}) {
  const exitFor = (action: () => void) => {
    close();
    action();
  };
  return (
    <View
      style={visible ? visibility.active : visibility.retained}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'auto' : 'none'}
      testID="diet-food-search-screen"
      aria-hidden={!visible}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        scrollEnabled={visible}
        style={styles.screen}
        contentContainerStyle={styles.sheet}
      >
        {visible && error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <MealFoodSearchPanel
          disabled={disabled || !visible}
          onChoose={result => {
            Keyboard.dismiss();
            onChoose(result);
          }}
          onNameOnly={onNameOnly}
          onDirect={name => {
            Keyboard.dismiss();
            onDirect(name);
          }}
          onCustomEdit={result => {
            Keyboard.dismiss();
            onCustomEdit(result);
          }}
          onSources={() => exitFor(onSources)}
        />
        {photoOption ? (
          <MealDetailPhotoMenuAction
            state={photoOption.state}
            disabled={disabled || !visible || photoOption.disabled}
            onFind={() => exitFor(photoOption.onFind)}
            onSettings={() => exitFor(photoOption.onSettings)}
          />
        ) : null}
        <AppButton
          disabled={disabled}
          onPress={close}
          title={t('diet.cancel')}
          variant="cancel"
        />
      </ScrollView>
    </View>
  );
}

const visibility = StyleSheet.create({
  active: { flex: 1 },
  retained: { ...StyleSheet.absoluteFill, opacity: 0 },
});
