import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { type ComponentRef, useRef, useState } from 'react';
import { Keyboard, type TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { NavigationModal } from '../navigation/NavigationModal';
import { appTypography } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';
import type { MealFoodDestination } from './localMealFoodWrites';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { DietEditorSheetSurface } from './DietEditorSheetSurface';
import { MealFoodSearchPanel } from './MealFoodSearchPanel';
import {
  MealDetailPhotoMenuAction,
  type MealFoodPhotoOption,
} from './MealDetailPhotoMenuAction';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { saveMealNameOnly } from './saveMealNameOnly';
import {
  MealFoodEditorSheet,
  type MealFoodEditorPanel as Panel,
} from './MealFoodEditorSheet';
import { MealMenuEditor } from './MealMenuEditor';
import { useMealFoodSave } from './useMealFoodSave';
import { useDietFoodSearchPresentation } from './useDietFoodSearchRail';

export function MealFoodEditor({
  meal,
  disabled,
  onSave,
  onChanged,
  photoOption,
}: {
  meal: MealEntry;
  disabled: boolean;
  onSave(meal: MealEntry): Promise<boolean>;
  onChanged(): void;
  photoOption?: MealFoodPhotoOption;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const queryInput = useRef<ComponentRef<typeof TextInput>>(null);
  const full = meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;
  const [panel, setPanel] = useState<Panel | null>(null);
  const open = searchOpen || panel !== null;
  const presentation = useDietFoodSearchPresentation(open);
  const { error, setError, saving, pending, persist, manage, write } =
    useMealFoodSave({
      mealId: meal.id,
      close: finish,
      reopenSearch: () => show(null),
      onChanged,
    });

  function dismissSheet() {
    if (pending.current) return;
    if (panel && searchOpen) show(null);
    else finish();
  }
  function show(next: Panel | null) {
    if (next) presentation.prepare();
    setError(null);
    setPanel(next);
  }

  function finish() {
    Keyboard.dismiss();
    setSearchOpen(false);
    show(null);
  }

  function showDirect(name = '') {
    const { newCustomFoodId } =
      require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
    Keyboard.dismiss();
    show({ kind: 'direct', name, id: newCustomFoodId() });
  }

  function editNutrition(
    item: MealMenuItem,
    destination: NonNullable<MealFoodDestination>,
  ) {
    const id = 'snapshot';
    show({
      kind: 'direct',
      name: item.name,
      id,
      destination,
      original: {
        id,
        name: item.name,
        servingAmount: item.servingAmount,
        servingUnit: item.servingUnit,
        servingLabel: item.servingLabel,
        nutrients: item.nutrientsPerServing,
        source: 'user_custom',
        estimatedBy: null,
        createdAt: meal.createdAt,
        updatedAt: meal.updatedAt,
        lastUsedAt: null,
      },
    });
  }

  const editorSheet = panel ? (
    <MealFoodEditorSheet
      panel={panel}
      partySize={meal.partySize}
      error={error}
      saving={saving}
      manage={manage}
      persist={persist}
      show={show}
      editNutrition={editNutrition}
    />
  ) : null;

  const searchAction = (
    <AppButton
      disabled={disabled || saving || full || panel !== null}
      onPress={() => {
        setError(null);
        presentation.prepare();
        setSearchOpen(true);
      }}
      testID="diet-meal-food-search"
      title={t('diet.food.search')}
      variant="secondary"
    />
  );

  return (
    <View style={{ gap: appSpacing.lg }}>
      {!searchOpen && !panel && error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={{ gap: appSpacing.sm }}>
        <Text accessibilityRole="header" style={appTypography.title3}>
          {t('diet.detail.registeredMenu')}
        </Text>
        <MealMenuEditor
          meal={meal}
          disabled={disabled || panel !== null}
          onSave={onSave}
          onEditFood={(item, index) =>
            show({
              kind: 'amount',
              item,
              destination: { index, previous: item },
            })
          }
        />
      </View>
      {photoOption ? (
        <MealDetailPhotoMenuAction
          {...photoOption}
          searchAction={searchAction}
          disabled={disabled || photoOption.disabled || full || panel !== null}
        />
      ) : (
        <View
          style={[styles.wrap, styles.menuActions]}
          testID="diet-meal-menu-add-actions"
        >
          {searchAction}
        </View>
      )}
      {open ? (
        <NavigationModal
          visible
          onRequestClose={dismissSheet}
          onShow={() => {
            if (searchOpen && !disabled) queryInput.current?.focus();
          }}
          presentationStyle={presentation.style}
          testID={searchOpen ? 'diet-food-search-sheet' : undefined}
        >
          <DietEditorSheetSurface
            edgeScrollIndicators
            glassClose
            glassBack={panel !== null && searchOpen}
            onCancel={dismissSheet}
            cancelTestID={
              panel ? 'diet-food-editor-back' : 'diet-food-search-close'
            }
            testID="diet-food-search-surface"
            cancelDisabled={saving}
          >
            {searchOpen ? (
              <DietEditorEdgeScrollView
                automaticallyAdjustKeyboardInsets
                keyboardShouldPersistTaps="handled"
                style={[
                  styles.screen,
                  styles.searchScreen,
                  panel && styles.hidden,
                ]}
                contentContainerStyle={styles.sheet}
                testID="diet-food-search-screen"
              >
                {error && !panel ? (
                  <Text accessibilityRole="alert" style={styles.error}>
                    {error}
                  </Text>
                ) : null}
                <MealFoodSearchPanel
                  hideTitle
                  inputRef={queryInput}
                  disabled={disabled || saving || full || panel !== null}
                  onChoose={result => {
                    Keyboard.dismiss();
                    show({
                      kind: 'amount',
                      item: mealFoodSnapshot(result),
                      destination: null,
                    });
                  }}
                  onNameOnly={name =>
                    saveMealNameOnly(
                      name,
                      meal,
                      onSave,
                      write,
                      setError,
                      finish,
                    )
                  }
                  onDirect={showDirect}
                  onCustomEdit={({ food }) => {
                    Keyboard.dismiss();
                    show({
                      kind: 'direct',
                      name: food.name,
                      id: food.id,
                      original: food,
                    });
                  }}
                />
              </DietEditorEdgeScrollView>
            ) : null}
            {editorSheet}
          </DietEditorSheetSurface>
        </NavigationModal>
      ) : null}
    </View>
  );
}
