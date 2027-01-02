import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { mealDetailStyles as styles } from './mealDetailStyles';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietNotice } from './DietNotice';
import { mealDetailTitleLabel } from './dietFormat';
import { useDietRemovalFocus } from './dietRemovalFocus';
import { confirmMealDeletion, confirmMealPhotoRemoval } from './dietPrompts';
import type { DietRouteActions } from './dietRouteActions';
import { openLinkedMeal, useOpenMealDetail } from './dietMealNavigation';
import {
  localDateKey,
  menuResultFor,
  useDietRepository,
  useDietSession,
} from './dietSession';
import { useMealDetailSidebar } from './useDietDuoSidebar';
import { useMealPhotoFiles } from './MealPhotoView';
import {
  announceStampNotice,
  joinNotices,
  takeStampNotice,
} from './mealStampNotice';
import { useDietMenuFind, useRegistrationAnalysis } from './useDietMenuFind';
import { useMealDetail } from './useMealDetail';
import { useMealDetailPhotoAdd } from './useMealDetailPhotoAdd';
import { useMealDetailExport } from './useMealDetailExport';
import { MealDetailContent } from './MealDetailContent';

type DetailProps = { readonly actions: DietRouteActions };

export function MealDetailRoute({ actions }: DetailProps) {
  const pending = useRegistrationAnalysis(actions);
  const [, session] = useDietSession();
  const [pendingRetry] = useState(() => {
    const current = session.getState();
    return current.mealAlbumRetry?.mealId === current.openMealId
      ? current.mealAlbumRetry
      : undefined;
  });
  useEffect(
    () => () => {
      // If analysis never returns to the editor, the route must release its pending selection.
      if (pendingRetry && session.getState().mealAlbumRetry === pendingRetry) {
        session.update({ mealAlbumRetry: null });
        pendingRetry.selection.release();
      }
    },
    [pendingRetry, session],
  );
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
  const [carriedRetry] = useState(() =>
    state.mealAlbumRetry?.mealId === mealId
      ? state.mealAlbumRetry.selection
      : undefined,
  );
  useEffect(() => {
    if (
      carriedRetry &&
      session.getState().mealAlbumRetry?.selection === carriedRetry
    )
      session.update({ mealAlbumRetry: null });
  }, [carriedRetry, session]);
  const add = useMealDetailPhotoAdd(
    repository,
    detail.state.status === 'missing' ? null : mealId,
    detail,
    actions,
    carriedRetry,
  );
  const stored = detail.state.status === 'ready' ? detail.state.stored : null;
  const files = useMealPhotoFiles(
    repository,
    stored?.photos.map(photo => photo.id) ?? [],
  );
  const menuFind = useDietMenuFind({ mealId, session, actions });
  const busy = detail.busy || add.busy || menuFind.opening;
  // A finished export or its notice clears the detail notice; an edit clears the export one.
  const clearError = () => detail.setError(null);
  const exporter = useMealDetailExport({
    stored,
    files,
    busy,
    clearError,
    owner: actions.ownership,
  });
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
  const deferRemovalFocus = useDietRemovalFocus();
  const deleteMeal = async (admitted = () => true) => {
    if (!mealId || !admitted() || !(await confirmMealDeletion()) || !admitted())
      return;
    const date = session.getState().date;
    setDeleting(true);
    const deleted = await detail
      .write(() => repository.deleteMeal(mealId, new Date().toISOString()))
      .finally(() => setDeleting(false));
    if (!deleted || !admitted() || session.getState().date !== date) return;
    const notice = { date, selectionEnded: false };
    const abandonFocus = deferRemovalFocus(session, actions.route?.key, notice);
    session.update({ openMealId: null, deletionNotice: notice });
    let requested = false;
    try {
      requested = await actions.onHome();
    } finally {
      if (!requested) abandonFocus();
    }
  };
  // The focused route owns the shared bottom dock or the current physical rail.
  const { deleteDocked, exportDocked } = useMealDetailSidebar({
    editable: Boolean(stored && mealId),
    disabled: busy,
    deleting,
    onDelete: () => deleteMeal(() => actions.ownership?.isCurrent() !== false),
    exportRail: exporter.rail,
  });

  const status = mealId ? detail.state.status : 'missing';
  const menuResult = menuResultFor(state, mealId);
  const heading = (
    <PageHeading
      accessibilityFocusKey={
        stored && (menuResult || stored.menuRecognition?.status === 'failed')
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

  const removePhoto = async (photoId: string, admitted: () => boolean) => {
    if (!admitted()) return;
    if (stored.photos.length <= 1) return deleteMeal(admitted);
    if (!(await confirmMealPhotoRemoval()) || !admitted()) return;
    await detail.write(() => repository.removePhoto(mealId, photoId));
  };

  return (
    <View style={styles.container} testID="diet-meal-screen">
      {heading}
      <MealDetailContent
        stored={stored}
        files={files}
        detail={detail}
        add={add}
        exporter={exporter}
        menuFind={menuFind}
        menuResult={menuResult}
        session={session}
        actions={actions}
        busy={busy}
        leaving={leaving}
        deleteDocked={deleteDocked}
        exportDocked={exportDocked}
        onOpenOtherMeal={openOtherMeal}
        onDeleteMeal={() =>
          deleteMeal(() => actions.ownership?.isCurrent() !== false)
        }
        onRemovePhoto={removePhoto}
      />
    </View>
  );
}
