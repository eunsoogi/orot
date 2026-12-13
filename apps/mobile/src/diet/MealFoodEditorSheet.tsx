import type { CustomFood, MealMenuItem } from '@orot/domain';
import { ScrollView } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { NavigationModal } from '../navigation/NavigationModal';
import type { MealFoodDestination } from './localMealFoodWrites';
import { MealFoodDirectPanel } from './MealFoodDirectPanel';
import { MealFoodPortionPanel } from './MealFoodPortionPanel';
import { editMealFoodSnapshot, mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import type { useMealFoodSave } from './useMealFoodSave';

export type MealFoodEditorPanel =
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

type Writer = ReturnType<typeof useMealFoodSave>;

export function MealFoodEditorSheet({
  panel,
  partySize,
  fromSearch,
  error,
  saving,
  pending,
  manage,
  persist,
  close,
  show,
  editNutrition,
}: {
  panel: MealFoodEditorPanel;
  partySize: number | null;
  fromSearch: boolean;
  error: string | null;
  saving: boolean;
  pending: Writer['pending'];
  manage: Writer['manage'];
  persist: Writer['persist'];
  close(): void;
  show(panel: MealFoodEditorPanel): void;
  editNutrition(
    item: MealMenuItem,
    destination: NonNullable<MealFoodDestination>,
  ): void;
}) {
  return (
    <NavigationModal
      visible
      onRequestClose={() => {
        if (!pending.current) close();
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
            partySize={partySize}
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
          onPress={close}
          testID="diet-food-editor-back"
          title={t(fromSearch ? 'diet.food.backToResults' : 'diet.cancel')}
          variant="cancel"
        />
      </ScrollView>
    </NavigationModal>
  );
}
