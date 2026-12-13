import { MEAL_LIMITS, mealNutritionTotals } from '@orot/domain';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { mealDetailStyles as styles } from './mealDetailStyles';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietMenuFindAction } from './DietMenuFindAction';
import { DietMenuRecognitionNotice } from './DietMenuRecognitionNotice';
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
import { useDietMenuFind, useRegistrationAnalysis } from './useDietMenuFind';
import { useMealDetail } from './useMealDetail';
import { useMealDetailPhotoAdd } from './useMealDetailPhotoAdd';
import {
  MealDetailExportButton,
  useMealDetailExport,
} from './useMealDetailExport';

type DetailProps = { readonly actions: DietRouteActions };

export function MealDetailRoute({ actions }: DetailProps) {
  const pending = useRegistrationAnalysis(actions);
  return pending ? null : <MealDetailEditor actions={actions} />;
}

function MealDetailEditor({ actions }: DetailProps) {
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
  const menuFind = useDietMenuFind({ mealId, session, actions });
  const busy = detail.busy || add.busy || menuFind.opening;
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
  const heading = (
    <PageHeading
      accessibilityFocusKey={
        stored &&
        (state.menuResult?.mealId === mealId ||
          stored.menuRecognition?.status === 'failed')
          ? null
          : stored
            ? mealId
            : status === 'missing'
              ? `missing:${mealId}`
              : null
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

  const findMenu = () => {
    menuFind.find().catch(() => undefined);
  };
  const menuFull = stored.meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;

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
      <DietMenuRecognitionNotice
        actions={actions}
        onRetry={findMenu}
        result={state.menuResult}
        retrying={leaving}
        session={session}
        stored={stored}
      />
      <MealDetailPhotos
        adding={add.busy}
        disabled={busy}
        files={files}
        onAdd={remaining => add.addPhotos(remaining).catch(() => undefined)}
        onRemove={photoId => removePhoto(photoId).catch(() => undefined)}
        stored={stored}
      />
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
      <DietMenuFindAction
        disabled={leaving || stored.photos.length === 0 || menuFull}
        onFind={findMenu}
        onOpenModelSettings={() => actions.push('settings-provider')}
        state={menuFind.state}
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
