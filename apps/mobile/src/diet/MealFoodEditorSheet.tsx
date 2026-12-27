import type { CustomFood, MealEntry, MealMenuItem } from '@orot/domain';
import { useContext } from 'react';
import { View } from 'react-native';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { AppText as Text } from '../layout/AppText';
import type { MealFoodDestination } from './localMealFoodWrites';
import { MealFoodDirectPanel } from './MealFoodDirectPanel';
import { MealFoodNewPanel } from './MealFoodNewPanel';
import { MealFoodPortionPanel } from './MealFoodPortionPanel';
import { editMealFoodSnapshot, mealFoodSnapshot } from './mealFoodSnapshot';
import { prepareManualNutritionSnapshot } from './manualMealFoodNutritionSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';
import type { useMealFoodSave } from './useMealFoodSave';

type EntryPanel =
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
      returningFromNutrition?: true;
    };

type Portion = Extract<EntryPanel, { kind: 'amount' }>;
type Snapshot = Extract<EntryPanel, { kind: 'direct' }>;
export type MealFoodEditorPanel =
  | EntryPanel
  | {
      kind: 'nutrition';
      portion: Portion;
      snapshot: Snapshot;
    };

/** Begin editing the saved nutrition snapshot, not the reusable catalog food. */
export function mealFoodNutritionPanel(
  portion: Portion,
  meal: MealEntry,
): MealFoodEditorPanel {
  const { item, destination } = portion;
  const id = 'snapshot';
  return {
    kind: 'nutrition',
    portion,
    snapshot: {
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
    },
  };
}

/** Resolve the visible editor's existing two- or three-control modal rail. */
export function editorSurfaceActions(panel: MealFoodEditorPanel | null) {
  if (panel?.kind === 'nutrition') {
    return {
      editRail: 'snapshot' as const,
      compactModalCommit: true,
      activeCommitId: 'page:save-food-nutrition',
    };
  }
  if (panel?.kind === 'direct')
    return {
      editRail: panel.destination ? ('snapshot' as const) : ('custom' as const),
    };
  if (panel?.kind === 'amount' && panel.destination)
    return {
      editRail: 'portion' as const,
      activeCommitId: 'page:save-food-portion',
    };
  return {};
}

type Writer = ReturnType<typeof useMealFoodSave>;

type SheetProps = {
  panel: MealFoodEditorPanel;
  mealId: string;
  partySize: number | null;
  error: string | null;
  saving: boolean;
  manage: Writer['manage'];
  persist: Writer['persist'];
  editNutrition(portion: Portion): void;
};

/** Keep the exact portion editor mounted under its child; only the visible
 * subtree can receive focus or publish modal rail actions. */
export function MealFoodEditorSheet({ panel, ...props }: SheetProps) {
  const actionHost = useContext(NavigationPrimaryActionContext);
  if (panel.kind !== 'amount' && panel.kind !== 'nutrition')
    return <MealFoodEditorFields {...props} panel={panel} />;
  const snapshot = panel.kind === 'nutrition' ? panel.snapshot : undefined;
  const portion = panel.kind === 'nutrition' ? panel.portion : panel;
  return (
    <>
      <View
        accessibilityElementsHidden={Boolean(snapshot)}
        importantForAccessibility={snapshot ? 'no-hide-descendants' : 'auto'}
        style={snapshot ? styles.hidden : styles.searchScreen}
      >
        <NavigationPrimaryActionContext.Provider
          value={snapshot ? null : actionHost}
        >
          <MealFoodEditorFields
            {...props}
            panel={portion}
            saving={props.saving || Boolean(snapshot)}
            returnFocusKey={
              !snapshot && portion.returningFromNutrition
                ? 'portion-nutrition-back'
                : undefined
            }
          />
        </NavigationPrimaryActionContext.Provider>
      </View>
      {snapshot && (
        <MealFoodEditorFields {...props} panel={snapshot} nestedNutrition />
      )}
    </>
  );
}

function MealFoodEditorFields({
  panel,
  mealId,
  partySize,
  error,
  saving,
  manage,
  persist,
  editNutrition,
  nestedNutrition,
  returnFocusKey,
}: Omit<SheetProps, 'panel'> & {
  panel: EntryPanel;
  nestedNutrition?: boolean;
  returnFocusKey?: string;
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
  const failure = error ? (
    <Text accessibilityRole="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;

  return (
    <Frame {...frame}>
      {panel.kind === 'amount' ? null : failure}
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
          key={panel.id}
          name={panel.name}
          id={panel.id}
          original={panel.original}
          nestedNutrition={nestedNutrition}
          saving={saving}
          onRemove={
            panel.original && !panel.destination
              ? () => manage(panel.original!, 'remove')
              : undefined
          }
          onSave={(food, enteredBasisAmount) => {
            const item = mealFoodSnapshot({ kind: 'custom', food });
            if (panel.destination) {
              const { previous } = panel.destination;
              const snapshot = nestedNutrition
                ? prepareManualNutritionSnapshot(
                    previous,
                    item,
                    enteredBasisAmount,
                  )
                : editMealFoodSnapshot(previous, item);
              return snapshot ? persist(snapshot, panel.destination) : false;
            }
            if (panel.original) return manage(food, 'update');
          }}
        />
      ) : (
        <MealFoodPortionPanel
          item={panel.item}
          failure={failure}
          partySize={panel.destination ? null : partySize}
          allowModalSave={Boolean(panel.destination)}
          returnFocusKey={returnFocusKey}
          saving={saving}
          onEditNutrition={
            panel.destination ? () => editNutrition(panel) : undefined
          }
          onSave={item => persist(item, panel.destination, panel.custom)}
        />
      )}
    </Frame>
  );
}
