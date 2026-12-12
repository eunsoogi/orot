import { mealNutritionTotals } from '@orot/domain';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietNotice } from './DietNotice';
import { DietNutritionSummary } from './DietNutritionSummary';
import { mealDetailTitleLabel } from './dietFormat';
import { startMealUndo } from './dietUndo';
import { confirmMealDeletion } from './dietPrompts';
import type { DietRouteActions } from './dietRouteActions';
import { openLinkedMeal, useOpenMealDetail } from './dietMealNavigation';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { useMealDetailSidebar } from './useDietDuoSidebar';
import { MealDetailPhotos } from './MealDetailPhotos';
import { MealSharePreview } from './MealSharePreview';
import { MealDetailNoticeSlot } from './MealDetailNoticeSlot';
import { MealFoodEditor } from './MealFoodEditor';
import { useMealPhotoFiles } from './MealPhotoView';
import {
  announceStampNotice,
  joinNotices,
  takeStampNotice,
} from './mealStampNotice';
import { MealSlotPartySection } from './MealSlotPartySection';
import { MealTimeSection } from './MealTimeSection';
import { useMealDetail } from './useMealDetail';
import { useMealDetailPhotoAdd } from './useMealDetailPhotoAdd';
import {
  MealDetailExportButton,
  useMealDetailExport,
} from './useMealDetailExport';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/**
 * 식사 상세 (SPEC 5.3-7, DESIGN_SPEC area 4.2): photos, time with its source, slot, party
 * size and menu names, each saved as soon as it changes, and deletion with undo on the home.
 */
export function MealDetailRoute({
  actions,
}: {
  readonly actions: DietRouteActions;
}) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  // The detail keeps the meal it opened with, so a meal opened from this one sits above it
  // and Back comes back here (#3318).
  const [mealId] = useState(state.openMealId);
  useOpenMealDetail(session, mealId);
  const detail = useMealDetail(repository, session, mealId, state.revision);
  const add = useMealDetailPhotoAdd(repository, mealId, detail);
  const stored = detail.state.status === 'ready' ? detail.state.stored : null;
  const files = useMealPhotoFiles(
    repository,
    stored?.photos.map(photo => photo.id) ?? [],
  );
  const busy = detail.busy || add.busy;
  // A finished export or its notice clears the detail notice; an edit clears the export one.
  const clearError = () => detail.setError(null);
  const exporter = useMealDetailExport({ stored, files, busy, clearError });
  const leaving = busy || exporter.rail.busy;
  const carried = state.mealNotice;
  const showNotice = detail.setError;
  const ready = detail.state.status === 'ready';
  // A notice carried from the home, joined by stamping that its save put off, shows and is
  // announced once, after the meal has loaded rather than over the loading placeholder.
  useEffect(() => {
    if (!ready) return;
    const shown = joinNotices(
      carried,
      mealId ? takeStampNotice(repository, mealId) : null,
    );
    if (carried) session.update({ mealNotice: null });
    if (!shown) return;
    showNotice(shown);
    announceStampNotice(shown);
  }, [carried, mealId, ready, repository, showNotice, session]);
  useNavigationLeaveStateRegistration({
    canLeave: !leaving,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: leaving,
    revision: Number(leaving),
    inputRevision: 0,
  });

  const [deleting, setDeleting] = useState(false);
  // Confirm first, then delete. Every meal detail opens from the 식단 home, which shows and
  // announces the six-second undo, so a delete lands there even from a meal opened from
  // another meal, rather than on that meal with no visible undo (#3367).
  const deleteMeal = async () => {
    if (!mealId || !(await confirmMealDeletion())) return;
    setDeleting(true);
    const deleted = await detail
      .write(() => repository.deleteMeal(mealId, new Date().toISOString()))
      .finally(() => setDeleting(false));
    if (!deleted) return;
    startMealUndo(session, repository, mealId, { openMealId: null });
    await actions.onHome();
  };
  // Duo moves "이 식사 삭제" to the bottom of the right rail; hooks run before early returns.
  const { deleteDocked, exportDocked } = useMealDetailSidebar({
    editable: Boolean(stored && mealId),
    disabled: busy,
    deleting,
    onDelete: deleteMeal,
    exportRail: exporter.rail,
  });

  const status = mealId ? detail.state.status : 'missing';
  // The title reads the same for every meal, so VoiceOver also hears the meal's time and
  // can tell that a linked meal opened (#3367). Focus moves there once the meal or "not
  // found" shows, not while loading; "not found" has its own key, so it still moves after
  // "다시 시도" (#3388).
  const heading = (
    <PageHeading
      accessibilityFocusKey={
        stored ? mealId : status === 'missing' ? `missing:${mealId}` : null
      }
      accessibilityLabel={
        stored ? mealDetailTitleLabel(stored.meal, localDateKey()) : undefined
      }
      testID="diet-meal-title"
    >
      {t('diet.detail.title')}
    </PageHeading>
  );
  if (!stored || !mealId) {
    return (
      <View style={styles.container} testID="diet-meal-screen">
        {heading}
        {status === 'loading' ? (
          <View
            accessibilityLabel={t('diet.loading')}
            accessible
            style={styles.skeleton}
            testID="diet-meal-loading"
          />
        ) : null}
        {status === 'error' ? (
          <DietNotice
            notice={{ message: t('diet.loadFailed') }}
            tone="danger"
          />
        ) : null}
        {status === 'error' ? (
          <AppButton
            onPress={detail.retry}
            testID="diet-meal-retry"
            title={t('diet.retry')}
            variant="secondary"
          />
        ) : null}
        {status === 'missing' ? (
          <Text style={styles.missing}>{t('diet.detail.missing')}</Text>
        ) : null}
      </View>
    );
  }

  // Following the link clears this meal's notice on purpose: its only action, seeing the
  // other meal, is done, and coming back to it would point there again (#3388 design).
  const openOtherMeal = (id: string) => {
    detail.setError(null);
    openLinkedMeal(session, actions, id);
  };

  const removePhoto = async (photoId: string) => {
    if (stored.photos.length <= 1) return deleteMeal();
    await detail.write(() => repository.removePhoto(mealId, photoId));
  };

  return (
    <View style={styles.container} testID="diet-meal-screen">
      {heading}
      <MealDetailNoticeSlot
        detailNotice={detail.error}
        exportNotice={exporter.notice}
        onOpenMeal={openOtherMeal}
        preparing={exporter.preparing}
      />
      <MealDetailPhotos
        adding={add.busy}
        disabled={busy}
        files={files}
        onAdd={remaining => add.addPhotos(remaining).catch(() => undefined)}
        onRemove={photoId => removePhoto(photoId).catch(() => undefined)}
        stored={stored}
      />
      <MealSharePreview {...exporter.preview} />
      {exportDocked ? null : <MealDetailExportButton rail={exporter.rail} />}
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
      <MealFoodEditor
        disabled={busy}
        meal={stored.meal}
        onSave={detail.save}
        onChanged={() => session.changed()}
        onSources={() => actions.push('settings-data-sources')}
      />
      <DietNutritionSummary
        scope="meal"
        totals={mealNutritionTotals(stored.meal.menuItems)}
      />
      {deleteDocked ? null : (
        <AppButton
          disabled={busy}
          onPress={() => deleteMeal().catch(() => undefined)}
          testID="diet-meal-delete"
          title={t('diet.detail.delete')}
          variant="destructive"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.xxl,
    paddingBottom: appSpacing.xxxl,
    ...pageHeadingStyles.inset,
  },
  missing: { color: appColors.secondary, fontSize: appFontSizes.body },
  skeleton: {
    aspectRatio: 4 / 3,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
});
