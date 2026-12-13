import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';
import type { MealFoodDestination } from './localMealFoodWrites';
import { MealFoodSearchPanel } from './MealFoodSearchPanel';
import {
  MealDetailPhotoMenuAction,
  type MealFoodPhotoOption,
} from './MealDetailPhotoMenuAction';
import { sourceDetail } from './mealFoodResultSource';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { saveMealNameOnly } from './saveMealNameOnly';
import {
  MealFoodEditorSheet,
  type MealFoodEditorPanel as Panel,
} from './MealFoodEditorSheet';
import { MealMenuOptions } from './MealMenuOptions';
import { MealMenuEditor } from './MealMenuEditor';
import { useMealFoodSave } from './useMealFoodSave';

export function MealFoodEditor({
  meal,
  disabled,
  onSave,
  onChanged,
  onSources,
  photoOption,
}: {
  meal: MealEntry;
  disabled: boolean;
  onSave(meal: MealEntry): Promise<boolean>;
  onChanged(): void;
  onSources(): void;
  photoOption?: MealFoodPhotoOption;
}) {
  const [fromSearch, setFromSearch] = useState(false);
  const [searchVersion, setSearchVersion] = useState(0);
  const [utilities, setUtilities] = useState(false);
  const full = meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;
  const [panel, setPanel] = useState<Panel | null>(null);
  const { error, setError, saving, pending, persist, manage, write } =
    useMealFoodSave({
      mealId: meal.id,
      close: finish,
      reopenSearch: () => show(null),
      onChanged,
    });

  function show(next: Panel | null) {
    if (!next) setFromSearch(false);
    setError(null);
    setPanel(next);
  }

  function finish() {
    Keyboard.dismiss();
    setSearchVersion(value => value + 1);
    show(null);
  }

  function fromInline(next: Panel) {
    Keyboard.dismiss();
    setFromSearch(true);
    show(next);
  }

  function showDirect(name = '') {
    const { newCustomFoodId } =
      require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
    fromInline({ kind: 'direct', name, id: newCustomFoodId() });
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

  return (
    <View style={{ gap: appSpacing.sm }}>
      <Text accessibilityRole="header" style={appTypography.title3}>
        {t('diet.detail.menu')}
      </Text>
      {!panel && error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View
        accessibilityElementsHidden={panel !== null}
        importantForAccessibility={panel ? 'no-hide-descendants' : 'auto'}
        style={{ gap: appSpacing.sm }}
      >
        <MealFoodSearchPanel
          key={searchVersion}
          inline
          disabled={disabled || saving || full || panel !== null}
          showUtilities={utilities}
          afterInput={
            photoOption ? (
              <MealDetailPhotoMenuAction
                {...photoOption}
                disabled={
                  disabled || photoOption.disabled || full || panel !== null
                }
              />
            ) : null
          }
          onChoose={result =>
            fromInline({
              kind: 'amount',
              item: mealFoodSnapshot(result),
              destination: null,
              detail: sourceDetail(result),
            })
          }
          onNameOnly={name =>
            saveMealNameOnly(name, meal, onSave, write, setError, finish)
          }
          onDirect={showDirect}
          onCustomEdit={({ food }) =>
            fromInline({
              kind: 'direct',
              name: food.name,
              id: food.id,
              original: food,
            })
          }
          onSources={() => {
            Keyboard.dismiss();
            onSources();
          }}
        />
      </View>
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
      <MealMenuOptions
        expanded={utilities}
        disabled={disabled || panel !== null}
        onPress={() => setUtilities(value => !value)}
      />
      {panel ? (
        <MealFoodEditorSheet
          panel={panel}
          partySize={meal.partySize}
          fromSearch={fromSearch}
          error={error}
          saving={saving}
          pending={pending}
          manage={manage}
          persist={persist}
          close={() => show(null)}
          show={show}
          editNutrition={editNutrition}
        />
      ) : null}
    </View>
  );
}
