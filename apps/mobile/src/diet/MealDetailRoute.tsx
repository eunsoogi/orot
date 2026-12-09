import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietExportProgress, DietNotice } from './DietNotice';
import { startMealUndo } from './dietUndo';
import { askToRetrySave, confirmMealDeletion } from './dietPrompts';
import { alreadyRegisteredNotice, failureNotice } from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import { useDietRepository, useDietSession } from './dietSession';
import { useMealDetailSidebar } from './useDietDuoSidebar';
import { MealDetailPhotos } from './MealDetailPhotos';
import { addPhotosWithRetry } from './mealDetailPhotoSave';
import { MealMenuEditor } from './MealMenuEditor';
import { useMealPhotoFiles } from './MealPhotoView';
import {
  announceStampNotice,
  joinNotices,
  takeStampNotice,
} from './mealStampNotice';
import { MealSlotPartySection } from './MealSlotPartySection';
import { MealTimeSection } from './MealTimeSection';
import { useDietPhotoAdd } from './useDietPhotoAdd';
import { useMealDetail } from './useMealDetail';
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
  const mealId = state.openMealId;
  const detail = useMealDetail(repository, session, mealId, state.revision);
  const add = useDietPhotoAdd(repository);
  const stored = detail.state.status === 'ready' ? detail.state.stored : null;
  const files = useMealPhotoFiles(
    repository,
    stored?.photos.map(photo => photo.id) ?? [],
  );
  const busy = detail.busy || add.busy;
  // An export clears the detail notice, and an edit the export one (#3307/#3311 design).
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
  // Confirm first, then delete; the home shows the six-second undo and announces it.
  const deleteMeal = async () => {
    if (!mealId || !(await confirmMealDeletion())) return;
    setDeleting(true);
    const deleted = await detail
      .write(() => repository.deleteMeal(mealId, new Date().toISOString()))
      .finally(() => setDeleting(false));
    if (!deleted) return;
    startMealUndo(session, repository, mealId, { openMealId: null });
    await actions.onBack();
  };
  // Duo moves "이 식사 삭제" to the bottom of the right rail; hooks run before early returns.
  const { deleteDocked, exportDocked } = useMealDetailSidebar({
    editable: Boolean(stored && mealId),
    disabled: busy,
    deleting,
    onDelete: deleteMeal,
    exportRail: exporter.rail,
  });

  const heading = (
    <PageHeading testID="diet-meal-title">{t('diet.detail.title')}</PageHeading>
  );
  if (!stored || !mealId) {
    const status = mealId ? detail.state.status : 'missing';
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

  const addPhotos = async (remaining: number) => {
    detail.setError(null);
    const outcome = await add.run(remaining);
    if (outcome.kind === 'error') detail.setError(outcome.message);
    if (outcome.kind !== 'prepared') return;
    const notices = [
      outcome.registered > 0
        ? t('diet.review.registered', { count: outcome.registered })
        : null,
      failureNotice(outcome.failures),
    ];
    // A failed save asks to retry the same photos; giving up keeps its own message rather
    // than the left-out notice (#3288).
    const { photos, source } = outcome;
    const relinked: { elsewhere?: string } = {};
    const save = async () => {
      const restored = await addPhotosWithRetry(
        repository,
        mealId,
        photos,
        source,
        askToRetrySave,
      );
      relinked.elsewhere = restored.find(p => p.mealId !== mealId)?.mealId;
    };
    if (photos.length > 0 && !(await detail.write(save))) return;
    // A lost photo of another meal went back there: say so and link it as the home does (#3280).
    const { elsewhere } = relinked;
    const existing = elsewhere ? alreadyRegisteredNotice(elsewhere) : null;
    // Stamping put off by a full device joins the same notice; a later edit clears it.
    const deferred = photos.length ? takeStampNotice(repository) : null;
    const shown = joinNotices(existing?.message, ...notices, deferred);
    if (shown) detail.setError({ ...existing, message: shown });
    announceStampNotice(deferred);
  };

  const openOtherMeal = (id: string) => {
    detail.setError(null);
    session.update({ openMealId: id });
  };

  const removePhoto = async (photoId: string) => {
    if (stored.photos.length <= 1) return deleteMeal();
    await detail.write(() => repository.removePhoto(mealId, photoId));
  };

  return (
    <View style={styles.container} testID="diet-meal-screen">
      {heading}
      {/* One notice slot: the preparing banner, else the latest action's notice. */}
      {exporter.preparing ? (
        <DietExportProgress />
      ) : exporter.notice ? (
        <DietNotice notice={exporter.notice} />
      ) : detail.error ? (
        <DietNotice notice={detail.error} onOpenMeal={openOtherMeal} />
      ) : null}
      <MealDetailPhotos
        adding={add.busy}
        disabled={busy}
        files={files}
        onAdd={remaining => addPhotos(remaining).catch(() => undefined)}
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
      <MealMenuEditor disabled={busy} meal={stored.meal} onSave={detail.save} />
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
