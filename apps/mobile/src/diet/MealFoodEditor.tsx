import {
  MEAL_LIMITS,
  type CustomFood,
  type MealEntry,
  type MealMenuItem,
} from '@orot/domain';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { NavigationModal } from '../navigation/NavigationModal';
import type { MealFoodDestination } from './localMealFoodWrites';
import { MealFoodDirectPanel } from './MealFoodDirectPanel';
import { MealFoodPortionPanel } from './MealFoodPortionPanel';
import { MealFoodSearchPanel } from './MealFoodSearchPanel';
import type { MealFoodSearchResult } from './mealFoodSearch';
import { editMealFoodSnapshot, mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { manualMenuItem } from './mealEdits';
import { MealMenuEditor } from './MealMenuEditor';
import { useMealFoodSave } from './useMealFoodSave';

type Panel =
  | { kind: 'search' }
  | {
      kind: 'direct';
      name: string;
      id: string;
      original?: CustomFood;
      destination?: MealFoodDestination;
    }
  | {
      kind: 'amount';
      item: MealMenuItem;
      destination: MealFoodDestination;
      detail?: string;
      custom?: CustomFood;
    };

function sourceDetail(result: MealFoodSearchResult) {
  if (result.kind === 'public') {
    return [
      result.food.manufacturer,
      result.food.sourceName,
      result.food.dataVersion,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const source = result.food.estimatedBy;
  return source ? `${source.recipient} · ${source.model}` : undefined;
}

export function MealFoodEditor({
  meal,
  disabled,
  onSave,
  onChanged,
  onSources,
}: {
  meal: MealEntry;
  disabled: boolean;
  onSave(meal: MealEntry): Promise<boolean>;
  onChanged(): void;
  onSources(): void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const { error, setError, saving, pending, persist, manage } = useMealFoodSave(
    {
      mealId: meal.id,
      close: () => setPanel(null),
      reopenSearch: () => setPanel({ kind: 'search' }),
      onChanged,
    },
  );

  function show(next: Panel | null) {
    setError(null);
    setPanel(next);
  }

  function showDirect(name = '') {
    const { newCustomFoodId } =
      require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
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

  const menuFull = meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;
  return (
    <View style={{ gap: appSpacing.sm }}>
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
      <AppButton
        disabled={disabled || menuFull}
        onPress={() => show({ kind: 'search' })}
        title={t('diet.food.addSearch')}
        variant="secondary"
      />
      <AppButton
        disabled={disabled || menuFull}
        onPress={() => showDirect()}
        title={t('diet.food.direct')}
      />
      {panel ? (
        <NavigationModal
          visible
          onRequestClose={() => {
            if (!pending.current) show(null);
          }}
          presentationStyle="pageSheet"
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={styles.screen}
            contentContainerStyle={styles.sheet}
          >
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            {panel.kind === 'search' ? (
              <MealFoodSearchPanel
                disabled={saving}
                onChoose={result =>
                  show({
                    kind: 'amount',
                    item: mealFoodSnapshot(result),
                    destination: null,
                    detail: sourceDetail(result),
                  })
                }
                onNameOnly={name => {
                  persist(manualMenuItem(name), null);
                }}
                onDirect={showDirect}
                onCustomEdit={({ food }) =>
                  show({
                    kind: 'direct',
                    name: food.name,
                    id: food.id,
                    original: food,
                  })
                }
                onSources={() => {
                  show(null);
                  onSources();
                }}
              />
            ) : panel.kind === 'direct' ? (
              <MealFoodDirectPanel
                name={panel.name}
                id={panel.id}
                original={panel.original}
                editingSnapshot={Boolean(panel.destination)}
                saving={saving}
                onRemove={
                  panel.original && !panel.destination
                    ? () => {
                        manage(panel.original!, 'remove');
                      }
                    : undefined
                }
                onSave={(food, keep) => {
                  const item = mealFoodSnapshot({ kind: 'custom', food });
                  if (panel.destination) {
                    persist(
                      editMealFoodSnapshot(panel.destination.previous, item),
                      panel.destination,
                    );
                    return;
                  }
                  if (panel.original) {
                    manage(food, 'update');
                    return;
                  }
                  show({
                    kind: 'amount',
                    item: keep ? item : { ...item, foodRef: null },
                    destination: null,
                    custom: keep ? food : undefined,
                  });
                }}
              />
            ) : (
              <MealFoodPortionPanel
                item={panel.item}
                partySize={meal.partySize}
                sourceDetail={panel.detail}
                saving={saving}
                onEditNutrition={
                  panel.destination
                    ? () => editNutrition(panel.item, panel.destination!)
                    : undefined
                }
                onSave={item => {
                  persist(item, panel.destination, panel.custom);
                }}
              />
            )}
            <AppButton
              disabled={saving}
              onPress={() => show(null)}
              title={t('diet.cancel')}
              variant="cancel"
            />
          </ScrollView>
        </NavigationModal>
      ) : null}
    </View>
  );
}
