import {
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
import {
  MealFoodAddSearch,
  type MealFoodPhotoOption,
} from './MealFoodAddSearch';
import { sourceDetail } from './mealFoodResultSource';
import { editMealFoodSnapshot, mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { saveMealNameOnly } from './saveMealNameOnly';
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
  const [panel, setPanel] = useState<Panel | null>(null);
  const { error, setError, saving, pending, persist, manage, write } =
    useMealFoodSave({
      mealId: meal.id,
      close: () => show(null),
      reopenSearch: () => setPanel({ kind: 'search' }),
      onChanged,
    });

  function show(next: Panel | null) {
    if (!next) setFromSearch(false);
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

  return (
    <View style={{ gap: appSpacing.sm }}>
      <MealMenuEditor
        meal={meal}
        disabled={disabled || panel !== null}
        onSave={onSave}
        onAdd={() => {
          setFromSearch(true);
          show({ kind: 'search' });
        }}
        onEditFood={(item, index) =>
          show({
            kind: 'amount',
            item,
            destination: { index, previous: item },
          })
        }
      />
      {panel ? (
        <NavigationModal
          visible
          onRequestClose={() => {
            if (!pending.current)
              show(
                fromSearch && panel.kind !== 'search'
                  ? { kind: 'search' }
                  : null,
              );
          }}
          presentationStyle="pageSheet"
        >
          {fromSearch ? (
            <MealFoodAddSearch
              visible={panel.kind === 'search'}
              error={error}
              disabled={disabled || saving}
              photoOption={photoOption}
              close={() => show(null)}
              onChoose={result =>
                show({
                  kind: 'amount',
                  item: mealFoodSnapshot(result),
                  destination: null,
                  detail: sourceDetail(result),
                })
              }
              onNameOnly={name =>
                saveMealNameOnly(name, meal, onSave, write, setError, () =>
                  show(null),
                )
              }
              onDirect={showDirect}
              onCustomEdit={({ food }) =>
                show({
                  kind: 'direct',
                  name: food.name,
                  id: food.id,
                  original: food,
                })
              }
              onSources={onSources}
            />
          ) : null}
          {panel.kind !== 'search' ? (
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
              {panel.kind === 'direct' ? (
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
                onPress={() => show(fromSearch ? { kind: 'search' } : null)}
                testID="diet-food-editor-back"
                title={t(
                  fromSearch ? 'diet.food.backToResults' : 'diet.cancel',
                )}
                variant="cancel"
              />
            </ScrollView>
          ) : null}
        </NavigationModal>
      ) : null}
    </View>
  );
}
