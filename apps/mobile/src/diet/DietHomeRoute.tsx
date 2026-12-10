import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietDateHeader } from './DietDateHeader';
import { DietHomeHeader } from './DietHomeHeader';
import {
  DietExportProgress,
  DietNotice,
  type DietNoticeContent,
} from './DietNotice';
import { askToRetrySave } from './dietPrompts';
import { registerAddedPhotos } from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { DietSelectionBar } from './DietSelectionBar';
import { DietUndoBar } from './DietUndoBar';
import { useDietHomeSidebar } from './useDietDuoSidebar';
import { MealCard } from './MealCard';
import { useMealPhotoFiles } from './MealPhotoView';
import { useHomeNotice } from './mealStampNotice';
import { useDietDay } from './useDietDay';
import { useDietAddLock } from './useDietAddLock';
import { useDietHomeExport } from './useDietHomeExport';
import { useDietPhotoAdd } from './useDietPhotoAdd';
import { useDietUndoFocus } from './useDietUndoFocus';
import { openMealDetail } from './dietMealNavigation';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/**
 * The 식단 tab root (SPEC 3, DESIGN_SPEC area 2): date navigation with a week strip, the
 * day's meals in time order, "사진 추가", and selection mode for exporting stamped photos.
 * Nutrition totals and day classification arrive in later PRs.
 */
export function DietHomeRoute({
  actions,
  active = true,
}: {
  readonly actions: DietRouteActions;
  readonly active?: boolean;
}) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  const today = localDateKey();
  const { state: day, retry } = useDietDay(
    repository,
    state.date,
    state.revision,
  );
  const add = useDietPhotoAdd(repository);
  // Saving, with its retry question, outlasts `add.busy`; adding and leaving wait for it.
  const lock = useDietAddLock();
  const busy = add.busy || lock.saving;
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
  const meals = day.status === 'ready' ? day.day.meals : [];
  useHomeNotice(setNotice);
  const files = useMealPhotoFiles(
    repository,
    meals.flatMap(stored => stored.photos.map(photo => photo.id)),
  );
  const pendingUndo = state.pendingUndoMealId;
  const exporting = useDietHomeExport({
    files,
    meals,
    pendingUndoMealId: pendingUndo,
    canSelect: day.status === 'ready' && day.day.hasAnyMeal && !busy,
    onNotice: setNotice,
  });
  const leaving = busy || exporting.busy;
  useNavigationLeaveStateRegistration({
    canLeave: !leaving,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: leaving,
    revision: Number(leaving),
    inputRevision: 0,
  });

  const openMeal = (mealId: string) =>
    openMealDetail(session, name => actions.push(name), mealId);

  const startAdd = () =>
    lock.run(async isMounted => {
      setNotice(null);
      const outcome = await add.run();
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
      );
      // Leaving is locked meanwhile; launch reconciliation covers files of a home that went away.
      if (!isMounted()) {
        if (step.kind === 'saved') session.changed();
        return;
      }
      switch (step.kind) {
        case 'notice':
          setNotice(step);
          return;
        case 'review':
          session.update({ review: step.review });
          actions.push('diet-review');
          return;
        case 'saved':
          // The home unmounts when the detail opens, so the detail shows the notice.
          session.changed({
            openMealId: step.mealId,
            mealNotice: step.notice ?? null,
          });
          actions.push('diet-meal');
          return;
      }
    });

  useEffect(() => {
    if (!active || leaving || !session.getState().pendingOverviewAdd) return;
    // Consume before opening the picker so cancel/back or an effect replay cannot reopen it.
    session.update({ pendingOverviewAdd: false });
    void startAdd().catch(() => undefined);
  });

  const { undo, titleFocusKey, cardFocusKey } = useDietUndoFocus({
    session,
    repository,
    pendingUndo,
    date: state.date,
    onFailed: () => setNotice({ message: t('diet.error.saveFailed') }),
  });
  // Duo keeps "+" (and the six-second undo) on the right rail instead of the header.
  const sidebar = useDietHomeSidebar({
    addBusy: busy,
    onAdd: () => startAdd().catch(() => undefined),
    pendingUndo: Boolean(pendingUndo),
    onUndo: () => undo().catch(() => undefined),
    exportRail: exporting.rail,
  });
  const addAction = (
    <AppButton
      busy={busy}
      onPress={() => startAdd().catch(() => undefined)}
      testID="diet-empty-add"
      title={t('diet.addPhoto')}
      variant="secondary"
    />
  );

  return (
    <View style={styles.container} testID="diet-screen">
      <DietHomeHeader
        busy={busy}
        canExport={exporting.rail.canSelect}
        focusKey={titleFocusKey}
        onAdd={() => startAdd().catch(() => undefined)}
        onExport={exporting.rail.onSelect}
        showsAdd={sidebar.showsHeaderAdd}
        showsExport={sidebar.showsHeaderExport}
      />
      <DietDateHeader
        date={state.date}
        datesWithMeals={day.status === 'ready' ? day.day.datesWithMeals : []}
        onChange={date => session.update({ date })}
        today={today}
      />
      {exporting.selecting ? (
        <DietSelectionBar
          {...exporting.bar}
          showsActions={sidebar.showsSelectionActions}
        />
      ) : null}
      {exporting.preparing ? <DietExportProgress /> : null}
      {notice ? <DietNotice notice={notice} onOpenMeal={openMeal} /> : null}
      {pendingUndo ? (
        <DietUndoBar
          mealId={pendingUndo}
          onUndo={undo}
          registerNavigationAction={!sidebar.hasDock}
        />
      ) : null}
      {day.status === 'loading' ? (
        <View
          accessibilityLabel={t('diet.loading')}
          style={styles.skeleton}
          testID="diet-loading"
        />
      ) : day.status === 'error' ? (
        <View style={styles.error} testID="diet-load-error">
          <Text accessibilityRole="alert" style={styles.errorText}>
            {t('diet.loadFailed')}
          </Text>
          <AppButton
            onPress={retry}
            size="compact"
            testID="diet-retry"
            title={t('diet.retry')}
            variant="secondary"
          />
        </View>
      ) : meals.length === 0 ? (
        <View style={styles.empty} testID="diet-empty">
          <Text style={styles.emptyText}>
            {day.day.hasAnyMeal ? t('diet.empty.day') : t('diet.empty.first')}
          </Text>
          {addAction}
        </View>
      ) : (
        <View style={styles.meals} testID="diet-meals">
          {meals.map(stored => (
            <MealCard
              files={files}
              focusKey={cardFocusKey(stored.meal.id)}
              key={stored.meal.id}
              stored={stored}
              {...exporting.cardProps(stored, () => openMeal(stored.meal.id))}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.xl,
    paddingBottom: appSpacing.xxl,
    ...pageHeadingStyles.inset,
  },
  skeleton: {
    aspectRatio: 4 / 3,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
  error: {
    backgroundColor: appColors.dangerSurface,
    borderRadius: appRadii.control,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  errorText: { color: appColors.danger, fontSize: appFontSizes.callout },
  empty: {
    alignItems: 'center',
    gap: appSpacing.lg,
    paddingVertical: appSpacing.xxxl,
  },
  emptyText: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    textAlign: 'center',
  },
  meals: { gap: appSpacing.lg },
});
