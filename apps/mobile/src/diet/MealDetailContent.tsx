import { MEAL_LIMITS, mealNutritionTotals } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { DietMenuRecognitionNotice } from './DietMenuRecognitionNotice';
import { DietNutritionSummary } from './DietNutritionSummary';
import type { DietRouteActions } from './dietRouteActions';
import type { DietMenuResult, DietSession } from './dietSession';
import { MealDetailNoticeSlot } from './MealDetailNoticeSlot';
import { MealDetailPhotos } from './MealDetailPhotos';
import { dietMealGridCellStyle } from './mealCardStyles';
import { MealFoodEditor } from './MealFoodEditor';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealSlotPartySection } from './MealSlotPartySection';
import { MealTimeSection } from './MealTimeSection';
import { useDietMealGridPlan } from './useDietMealGridPlan';
import type { useDietMenuFind } from './useDietMenuFind';
import type { useMealDetail } from './useMealDetail';
import {
  MealDetailExportButton,
  type useMealDetailExport,
} from './useMealDetailExport';
import type { useMealDetailPhotoAdd } from './useMealDetailPhotoAdd';

interface Props {
  stored: StoredMeal;
  files: Record<string, MealPhotoFiles> | null;
  detail: ReturnType<typeof useMealDetail>;
  add: ReturnType<typeof useMealDetailPhotoAdd>;
  exporter: ReturnType<typeof useMealDetailExport>;
  menuFind: ReturnType<typeof useDietMenuFind>;
  menuResult: DietMenuResult | null;
  session: DietSession;
  actions: DietRouteActions;
  originCardCount: number;
  busy: boolean;
  leaving: boolean;
  deleteDocked: boolean;
  exportDocked: boolean;
  onOpenOtherMeal(id: string): void;
  onDeleteMeal(): Promise<void>;
  onRemovePhoto(id: string, current: () => boolean): Promise<void>;
}

/** A saved overview, not an always-open photo/menu/metadata form. */
export function MealDetailContent({
  stored,
  files,
  detail,
  add,
  exporter,
  menuFind,
  menuResult,
  session,
  actions,
  originCardCount,
  busy,
  leaving,
  deleteDocked,
  exportDocked,
  onOpenOtherMeal,
  onDeleteMeal,
  onRemovePhoto,
}: Props) {
  const plan = useDietMealGridPlan(originCardCount);
  const findMenu = () => {
    menuFind.find().catch(() => undefined);
  };
  const canFindPhotoMenu =
    !leaving && stored.meal.menuItems.length < MEAL_LIMITS.menuItemsPerMeal;
  return (
    <>
      <MealDetailNoticeSlot
        detailNotice={detail.error}
        exportNotice={exporter.notice}
        onOpenMeal={onOpenOtherMeal}
        preparing={exporter.preparing}
      />
      <View
        onLayout={({ nativeEvent }) =>
          plan.setMeasuredWidth(nativeEvent.layout.width)
        }
        testID="diet-meal-detail-layout"
      >
        <View
          style={[
            styles.content,
            plan.width !== undefined && {
              width: plan.width,
              marginLeft: plan.leadingInset,
            },
          ]}
        >
          <View
            style={[
              styles.photoCell,
              plan.cardWidth !== undefined && { width: plan.cardWidth },
            ]}
            testID="diet-meal-detail-photo-cell"
          >
            <MealDetailPhotos
              adding={add.busy}
              disabled={busy}
              files={files}
              currentOwner={() => actions.ownership?.isCurrent() !== false}
              onAdd={remaining =>
                add.addPhotos(remaining).catch(() => undefined)
              }
              onRemove={(id, current) =>
                onRemovePhoto(id, current).catch(() => undefined)
              }
              stored={stored}
            />
          </View>
          <View style={styles.metadata} testID="diet-meal-detail-secondary">
            <MealTimeSection
              disabled={busy}
              onPickerOpenChange={exporter.onPickerOpenChange}
              onSave={detail.save}
              stored={stored}
            />
            <MealSlotPartySection
              disabled={busy}
              meal={stored.meal}
              onSave={detail.save}
            />
          </View>
          <View style={styles.menu} testID="diet-meal-menu-primary">
            <MealFoodEditor
              disabled={busy}
              meal={stored.meal}
              onSave={detail.save}
              onChanged={() => session.changed()}
              photoOption={{
                hasPhotos: stored.photos.length > 0,
                disabled: !canFindPhotoMenu,
                state: menuFind.state,
                onFind: findMenu,
                onSettings: () => actions.push('settings-provider'),
              }}
            />
            <DietMenuRecognitionNotice
              actions={actions}
              onRetry={findMenu}
              result={menuResult}
              retrying={leaving}
              session={session}
              stored={stored}
            />
          </View>
        </View>
      </View>
      <DietNutritionSummary
        scope="meal"
        totals={mealNutritionTotals(stored.meal.menuItems)}
      />
      {exportDocked ? null : <MealDetailExportButton rail={exporter.rail} />}
      {deleteDocked ? null : (
        <AppButton
          disabled={busy}
          onPress={() => onDeleteMeal().catch(() => undefined)}
          testID="diet-meal-delete"
          title={t('diet.detail.delete')}
          variant="destructive"
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: appSpacing.lg },
  photoCell: dietMealGridCellStyle,
  metadata: { gap: appSpacing.md },
  menu: {
    backgroundColor: appColors.surface,
    gap: appSpacing.sm,
    borderRadius: appRadii.card,
    padding: appSpacing.md,
  },
});
