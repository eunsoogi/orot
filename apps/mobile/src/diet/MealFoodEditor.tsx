import { MEAL_LIMITS, type MealEntry } from '@orot/domain';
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
  mealFoodNutritionPanel,
  editorSurfaceActions,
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
  const [searchTarget, setSearchTarget] = useState<MealFoodDestination>();
  const searchOpen = searchTarget !== undefined;
  const queryInput = useRef<ComponentRef<typeof TextInput>>(null);
  const full = meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;
  const [panel, setPanel] = useState<Panel | null>(null);
  const presentation = useDietFoodSearchPresentation(
    searchOpen || panel !== null,
  );
  const { error, setError, saving, pending, persist, manage, write } =
    useMealFoodSave({
      mealId: meal.id,
      close: finish,
      reopenSearch: () => show(null),
      onChanged,
    });

  function openSearch(target: MealFoodDestination) {
    setError(null);
    presentation.prepare(true);
    setSearchTarget(target);
  }

  function dismissSheet() {
    if (pending.current) return;
    if (panel?.kind === 'nutrition') {
      Keyboard.dismiss();
      show({ ...panel.portion, returningFromNutrition: true });
    } else if (panel && searchOpen) show(null);
    else finish();
  }
  function show(next: Panel | null) {
    if (next)
      presentation.prepare(
        next.kind === 'direct' ||
          (next.kind === 'amount' && Boolean(next.destination)),
      );
    setError(null);
    setPanel(next);
  }

  function finish() {
    Keyboard.dismiss();
    setSearchTarget(undefined);
    show(null);
  }

  function showDirect(name = '') {
    const { newCustomFoodId } =
      require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
    Keyboard.dismiss();
    show({ kind: 'new', mealId: meal.id, name, id: newCustomFoodId() });
  }

  const editorSheet = panel ? (
    <MealFoodEditorSheet
      panel={panel}
      mealId={meal.id}
      partySize={meal.partySize}
      error={error}
      saving={saving}
      manage={manage}
      persist={persist}
      editNutrition={portion => show(mealFoodNutritionPanel(portion, meal))}
    />
  ) : null;
  const searchAction = (
    <AppButton
      disabled={disabled || saving || full || panel !== null}
      onPress={() => openSearch(null)}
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
          onLinkFood={(previous, index) =>
            openSearch({ index, previous, linkNutrition: true })
          }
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
      {searchOpen || panel ? (
        <NavigationModal
          visible
          onRequestClose={dismissSheet}
          onShow={() => {
            if (searchOpen && !panel && !disabled) queryInput.current?.focus();
          }}
          presentationStyle={presentation.style}
          testID={searchOpen ? 'diet-food-search-sheet' : undefined}
        >
          <DietEditorSheetSurface
            edgeScrollIndicators
            preservingRail={presentation.style === 'overFullScreen'}
            {...editorSurfaceActions(panel)}
            glassClose
            glassBack={
              panel?.kind === 'nutrition' || (panel !== null && searchOpen)
            }
            onCancel={dismissSheet}
            cancelTestID={
              panel ? 'diet-food-editor-back' : 'diet-food-search-close'
            }
            testID="diet-food-search-surface"
            cancelDisabled={saving}
          >
            {searchOpen ? (
              <DietEditorEdgeScrollView
                automaticallyAdjustContentInsets={false}
                automaticallyAdjustKeyboardInsets
                contentInsetAdjustmentBehavior="never"
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                style={[
                  styles.screen,
                  styles.searchScreen,
                  panel && styles.hidden,
                ]}
                contentContainerStyle={[styles.sheet, styles.searchContent]}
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
                  initialQuery={searchTarget?.previous.name}
                  disabled={
                    disabled ||
                    saving ||
                    (full && !searchTarget) ||
                    panel !== null
                  }
                  onChoose={result => {
                    Keyboard.dismiss();
                    const item = mealFoodSnapshot(result);
                    if (searchTarget) persist(item, searchTarget);
                    else show({ kind: 'amount', item, destination: null });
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
