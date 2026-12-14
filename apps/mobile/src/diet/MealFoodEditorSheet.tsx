import type { CustomFood, MealMenuItem } from '@orot/domain';
import { ScrollView, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { AppText as Text } from '../layout/AppText';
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
      custom?: CustomFood;
    };

type Writer = ReturnType<typeof useMealFoodSave>;

export function MealFoodEditorSheet({
  panel,
  partySize,
  fromSearch,
  error,
  saving,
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
  manage: Writer['manage'];
  persist: Writer['persist'];
  close(): void;
  show(panel: MealFoodEditorPanel): void;
  editNutrition(
    item: MealMenuItem,
    destination: NonNullable<MealFoodDestination>,
  ): void;
}) {
  const frame =
    panel.kind === 'direct'
      ? {
          style: styles.screen,
          keyboardShouldPersistTaps: 'handled' as const,
          contentContainerStyle: styles.sheet,
        }
      : { style: styles.searchScreen };
  const Frame = panel.kind === 'direct' ? ScrollView : View;

  return (
    <Frame {...frame}>
      <View style={styles.editorNavigation}>
        <AppButton
          accessibilityLabel={t(
            fromSearch ? 'diet.food.backToResults' : 'diet.cancel',
          )}
          disabled={saving}
          leadingContent={
            <AppSymbol
              name="chevron.backward"
              size={15}
              color={appColors.secondary}
            />
          }
          onPress={close}
          size="compact"
          testID="diet-food-editor-back"
          title={t(fromSearch ? 'diet.food.searchResults' : 'diet.cancel')}
          variant="text"
        />
      </View>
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
    </Frame>
  );
}
