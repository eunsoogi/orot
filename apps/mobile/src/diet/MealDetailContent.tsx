import { MEAL_LIMITS, mealNutritionTotals } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { appSpacing } from '../layout/appSpacing';
import { DietMenuRecognitionNotice } from './DietMenuRecognitionNotice';
import { DietNutritionSummary } from './DietNutritionSummary';
import type { DietRouteActions } from './dietRouteActions';
import type { DietMenuResult, DietSession } from './dietSession';
import { MealDetailNoticeSlot } from './MealDetailNoticeSlot';
import { MealDetailPhotos } from './MealDetailPhotos';
import { MealDetailPhotoMenuAction } from './MealDetailPhotoMenuAction';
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
  busy: boolean;
  leaving: boolean;
  deleteDocked: boolean;
  exportDocked: boolean;
  onOpenOtherMeal(id: string): void;
  onDeleteMeal(): Promise<void>;
  onRemovePhoto(id: string): Promise<void>;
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
  busy,
  leaving,
  deleteDocked,
  exportDocked,
  onOpenOtherMeal,
  onDeleteMeal,
  onRemovePhoto,
}: Props) {
  const plan = useDietMealGridPlan(2);
  const wide = plan.columns === 2;
  const panel = wide ? { width: plan.cardWidth } : styles.single;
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
            styles.overview,
            wide && { width: plan.width, marginLeft: plan.leadingInset },
          ]}
        >
          <View style={[styles.panel, panel]}>
            <MealDetailPhotos
              adding={add.busy}
              disabled={busy}
              files={files}
              currentOwner={() => actions.ownership?.isCurrent() !== false}
              onAdd={remaining =>
                add.addPhotos(remaining).catch(() => undefined)
              }
              onRemove={id => onRemovePhoto(id).catch(() => undefined)}
              stored={stored}
            />
            <MealTimeSection
              disabled={busy}
              onPickerOpenChange={exporter.onPickerOpenChange}
              onSave={detail.save}
              stored={stored}
            />
          </View>
          <View style={[styles.panel, panel]}>
            <MealFoodEditor
              disabled={busy}
              meal={stored.meal}
              onSave={detail.save}
              onChanged={() => session.changed()}
              onSources={() => actions.push('settings-data-sources')}
              photoOption={
                stored.photos.length > 0
                  ? close => (
                      <MealDetailPhotoMenuAction
                        disabled={!canFindPhotoMenu}
                        state={menuFind.state}
                        onFind={() => {
                          close();
                          findMenu();
                        }}
                        onSettings={() => {
                          close();
                          actions.push('settings-provider');
                        }}
                      />
                    )
                  : undefined
              }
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
      <MealSlotPartySection
        disabled={busy}
        meal={stored.meal}
        onSave={detail.save}
      />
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
  overview: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.lg,
  },
  panel: { gap: appSpacing.sm, minWidth: 0 },
  single: { width: '100%' },
});
