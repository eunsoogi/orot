import type { CustomFood, MealEntry, MealMenuItem } from '@orot/domain';
import { View } from 'react-native';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { AppText as Text } from '../layout/AppText';
import type { MealFoodDestination } from './localMealFoodWrites';
import { MealFoodDirectPanel } from './MealFoodDirectPanel';
import { MealFoodNewPanel } from './MealFoodNewPanel';
import { MealFoodPortionPanel } from './MealFoodPortionPanel';
import { editMealFoodSnapshot, mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import type { useMealFoodSave } from './useMealFoodSave';

export type MealFoodEditorPanel =
  | { kind: 'new'; mealId: string; name: string; id: string }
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
      custom?: CustomFood;
    };

/** Begin editing the saved nutrition snapshot, not the reusable catalog food. */
export function mealFoodNutritionPanel(
  item: MealMenuItem,
  destination: NonNullable<MealFoodDestination>,
  meal: MealEntry,
): MealFoodEditorPanel {
  const id = 'snapshot';
  return {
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
  };
}

type Writer = ReturnType<typeof useMealFoodSave>;

export function MealFoodEditorSheet({
  panel,
  mealId,
  partySize,
  error,
  saving,
  manage,
  persist,
  editNutrition,
}: {
  panel: MealFoodEditorPanel;
  mealId: string;
  partySize: number | null;
  error: string | null;
  saving: boolean;
  manage: Writer['manage'];
  persist: Writer['persist'];
  editNutrition(
    item: MealMenuItem,
    destination: NonNullable<MealFoodDestination>,
  ): void;
}) {
  const frame =
    panel.kind !== 'amount'
      ? {
          style: styles.screen,
          automaticallyAdjustKeyboardInsets: true,
          keyboardShouldPersistTaps: 'handled' as const,
          contentContainerStyle: styles.sheet,
        }
      : { style: styles.searchScreen };
  const Frame = panel.kind === 'amount' ? View : DietEditorEdgeScrollView;
  if (panel.kind === 'new' && panel.mealId !== mealId) return null;

  return (
    <Frame {...frame}>
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {panel.kind === 'new' ? (
        <MealFoodNewPanel
          key={panel.id}
          name={panel.name}
          id={panel.id}
          partySize={partySize}
          saving={saving}
          onSave={(item, custom) => persist(item, null, custom)}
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
          onSave={food => {
            const item = mealFoodSnapshot({ kind: 'custom', food });
            if (panel.destination) {
              persist(
                editMealFoodSnapshot(panel.destination.previous, item),
                panel.destination,
              );
              return;
            }
            if (panel.original) manage(food, 'update');
          }}
        />
      ) : (
        <MealFoodPortionPanel
          item={panel.item}
          partySize={panel.destination ? null : partySize}
          allowModalSave={Boolean(panel.destination)}
          saving={saving}
          onEditNutrition={
            panel.destination
              ? () => editNutrition(panel.item, panel.destination!)
              : undefined
          }
          onSave={item => persist(item, panel.destination, panel.custom)}
        />
      )}
    </Frame>
  );
}
