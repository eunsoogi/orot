import { dietHomeStyles as styles } from './dietHomeStyles';
import { useDietHomeTabAuthority } from './useDietHomeTabAuthority';
import { dayNutritionTotals } from '@orot/domain';
import { useEffect } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietDateHeader } from './DietDateHeader';
import { DietHomeHeader } from './DietHomeHeader';
import { DietMealGrid } from './DietMealGrid';
import { DietNutritionSummary } from './DietNutritionSummary';
import { DietExportProgress, DietNotice } from './DietNotice';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { DietSelectionBar } from './DietSelectionBar';
import { DietUndoBar } from './DietUndoBar';
import { useDietHomeSidebar } from './useDietDuoSidebar';
import { MealCard } from './MealCard';
import { useMealPhotoFiles } from './MealPhotoView';
import { useDietHomeNotice } from './useDietHomeNotice';
import { useDietDay } from './useDietDay';
import { useDietHomeAdd } from './useDietHomeAdd';
import { useDietHomeExport } from './useDietHomeExport';
import { useDietUndoFocus } from './useDietUndoFocus';
import { openMealDetail } from './dietMealNavigation';

/** Date, meal cards and photo export for the Diet tab. */
export function DietHomeRoute({
  actions,
  active = true,
}: {
  readonly actions: DietRouteActions;
  readonly active?: boolean;
}) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  const { input, guard, canAct, canComplete, retained } =
    useDietHomeTabAuthority(active, repository, state);
  const {
    state: day,
    retry,
    recoverySettled,
  } = useDietDay(input.repository, input.state.date, input.state.revision);
  const { admission, notice, setNotice } = useDietHomeNotice(
    repository,
    active,
  );
  const actionCurrent = retained
    ? () => admission.current && canAct()
    : undefined;
  const { busy, startAdd } = useDietHomeAdd({
    repository,
    session,
    actions,
    setNotice,
    actionCurrent,
    repositoryCurrent: () => admission.current,
  });
  const meals = day.status === 'ready' ? day.day.meals : [];
  const files = useMealPhotoFiles(
    input.repository,
    meals.flatMap(stored => stored.photos.map(photo => photo.id)),
    recoverySettled,
    retained
      ? { revision: input.state.revision, enabled: active, current: canAct }
      : undefined,
  );
  const pendingUndo = input.state.pendingUndoMealId;
  const exporting = useDietHomeExport({
    admission,
    files,
    meals,
    pendingUndoMealId: pendingUndo,
    canSelect:
      recoverySettled && day.status === 'ready' && day.day.hasAnyMeal && !busy,
    onNotice: setNotice,
    actionCurrent,
    routeOwner: actions.ownership,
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

  const openMeal = guard((mealId: string) => {
    if (recoverySettled && admission.current)
      openMealDetail(session, name => actions.push(name), mealId);
  });
  const onAdd = guard(() => startAdd().catch(() => undefined));

  useEffect(() => {
    if (
      !active ||
      !canAct() ||
      leaving ||
      !session.getState().pendingOverviewAdd
    )
      return;
    // Consume before opening the picker so cancel/back or an effect replay cannot reopen it.
    session.update({ pendingOverviewAdd: false });
    onAdd();
  });

  const { undo, titleFocusKey, cardFocusKey } = useDietUndoFocus({
    session,
    repository,
    pendingUndo,
    date: input.state.date,
    onFailed: () => setNotice({ message: t('diet.error.saveFailed') }),
  });
  const onUndo = guard(() =>
    undo(retained ? () => admission.current && canComplete() : undefined).catch(
      () => undefined,
    ),
  );
  const onExport = guard(exporting.rail.onSelect);
  // Duo keeps "+" (and the six-second undo) on the right rail instead of the header.
  const sidebar = useDietHomeSidebar({
    addBusy: busy,
    onAdd,
    pendingUndo: Boolean(pendingUndo),
    onUndo,
    exportRail: {
      ...exporting.rail,
      onSelect: onExport,
      onExport: guard(exporting.rail.onExport),
      onCancel: guard(exporting.rail.onCancel),
    },
  });
  const addAction = (
    <AppButton
      busy={busy}
      onPress={onAdd}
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
        onAdd={onAdd}
        onExport={onExport}
        showsAdd={sidebar.showsHeaderAdd}
        showsExport={sidebar.showsHeaderExport}
        selectionActions={
          sidebar.showsSelectionActions ? sidebar.exportActions : undefined
        }
      />
      <DietDateHeader
        date={input.state.date}
        datesWithMeals={day.status === 'ready' ? day.day.datesWithMeals : []}
        onChange={guard(date => session.update({ date }))}
        today={localDateKey()}
      />
      {exporting.selecting ? <DietSelectionBar {...exporting.bar} /> : null}
      {exporting.preparing ? <DietExportProgress /> : null}
      {notice ? <DietNotice notice={notice} onOpenMeal={openMeal} /> : null}
      {pendingUndo ? (
        <DietUndoBar
          mealId={pendingUndo}
          onUndo={onUndo}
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
            onPress={guard(retry)}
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
        <>
          <DietNutritionSummary
            scope="day"
            totals={dayNutritionTotals(meals.map(({ meal }) => meal))}
          />
          <DietMealGrid>
            {meals.map(stored => {
              const card = exporting.cardProps(stored, () =>
                openMeal(stored.meal.id),
              );
              return (
                <MealCard
                  disabled={!recoverySettled}
                  files={files}
                  focusKey={cardFocusKey(stored.meal.id)}
                  key={stored.meal.id}
                  mediaCurrent={() =>
                    active && recoverySettled && admission.current && canAct()
                  }
                  stored={stored}
                  {...card}
                  onOpen={guard(card.onOpen)}
                  onSelectForExport={
                    card.onSelectForExport &&
                    guard(() => {
                      const live = session.getState();
                      if (
                        !active ||
                        live.date !== input.state.date ||
                        live.revision !== input.state.revision
                      )
                        return false;
                      return card.onSelectForExport?.();
                    })
                  }
                />
              );
            })}
          </DietMealGrid>
        </>
      )}
    </View>
  );
}
