import { MEAL_LIMITS, mealNutritionTotals } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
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
import { MealFoodEditor } from './MealFoodEditor';
import { MealSharePreview } from './MealSharePreview';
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
  busy,
  leaving,
  deleteDocked,
  exportDocked,
  onOpenOtherMeal,
  onDeleteMeal,
  onRemovePhoto,
}: Props) {
  const plan = useDietMealGridPlan(2);
  const [previewOpen, setPreviewOpen] = useState(false);
  const sideBySide = plan.columns === 2;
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
          testID="diet-meal-detail-content"
          style={[
            styles.content,
            plan.availableWidth !== undefined && {
              width: plan.availableWidth,
              marginLeft: plan.leadingInset,
            },
          ]}
        >
          <View style={styles.photoCell} testID="diet-meal-detail-photo-cell">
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
          <View
            style={[styles.content, sideBySide && styles.sideBySide]}
            testID="diet-meal-detail-panels"
          >
            <View
              style={[styles.metadata, sideBySide && styles.column]}
              testID="diet-meal-detail-secondary"
            >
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
            <View
              style={[styles.menu, sideBySide && styles.column]}
              testID="diet-meal-menu-primary"
            >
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
      </View>
      <DietNutritionSummary
        scope="meal"
        totals={mealNutritionTotals(stored.meal.menuItems)}
      />
      <AppButton
        disabled={!exporter.canPreview}
        onPress={() => setPreviewOpen(true)}
        testID="diet-meal-share-preview"
        title={t('diet.share.openPreview')}
        variant="secondary"
      />
      {previewOpen ? (
        <Modal
          presentationStyle="pageSheet"
          onRequestClose={() => setPreviewOpen(false)}
        >
          <ScrollView
            style={styles.sheet}
            contentContainerStyle={styles.sheetContent}
          >
            <MealSharePreview {...exporter.preview} />
            <MealDetailExportButton
              rail={exporter.rail}
              testID="diet-meal-preview-export"
            />
            <AppButton
              onPress={() => setPreviewOpen(false)}
              title={t('diet.cancel')}
              variant="cancel"
            />
          </ScrollView>
        </Modal>
      ) : null}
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
  sideBySide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { flex: 1, minWidth: 0 },
  photoCell: { width: '100%' },
  metadata: { gap: appSpacing.md },
  menu: {
    backgroundColor: appColors.surface,
    gap: appSpacing.sm,
    borderRadius: appRadii.card,
    padding: appSpacing.md,
  },
  sheet: { backgroundColor: appColors.background },
  sheetContent: { padding: appSpacing.xxl, gap: appSpacing.lg },
});
