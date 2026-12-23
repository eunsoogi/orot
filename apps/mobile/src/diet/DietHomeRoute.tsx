import { DietDayClassificationSlot } from './DietDayClassificationSlot';
import { dietHomeStyles as styles } from './dietHomeStyles';
import { useDietHomeTabAuthority } from './useDietHomeTabAuthority';
import {
  useNavigationRouteFloatingHeader,
  useNavigationRouteFloatingHeaderAvailable,
} from '../navigation/NavigationRouteFloatingHeader';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { dayNutritionTotals } from '@orot/domain';
import { useDietOverviewAddEffect } from './useDietOverviewAddEffect';
import { View } from 'react-native';
import { t } from '../i18n';
import { DietHomeDayFallback } from './DietHomeEmpty';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietDateHeader } from './DietDateHeader';
import { DietHomeHeader } from './DietHomeHeader';
import { DietMealGrid } from './DietMealGrid';
import { DietNutritionSummary } from './DietNutritionSummary';
import { DietNotice, DietProgress } from './DietNotice';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { DietUndoBar } from './DietUndoBar';
import { useDietHomeSidebar } from './useDietDuoSidebar';
import { MealCard } from './MealCard';
import {
  dietPhotoDateCurrent,
  useDietHomeDay,
  useDietHomePhotoPresentation,
} from './useDietHomePhotoPresentation';
import { useDietHomeNotice } from './useDietHomeNotice';
import { useDietHomeAdd } from './useDietHomeAdd';
import { useDietHomeExport } from './useDietHomeExport';
import { selectedMealDeletionContext } from './useDietSelectedMealDeletion';
import { useDietUndoFocus } from './useDietUndoFocus';
import { openMealDetail } from './dietMealNavigation';

/** Date, meal cards and photo export for the Diet tab. */
export function DietHomeRoute({
  actions,
  active = true,
}: Readonly<{ actions: DietRouteActions; active?: boolean }>) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  const { input, guard, canAct, canComplete, ownsVisit, retained } =
    useDietHomeTabAuthority(active, repository, state);
  const loaded = useDietHomeDay(input, retained ? session : undefined, canAct);
  const {
    state: day,
    settledRevision,
    dayCurrent,
    retry,
    photoRecoverySettled,
    recoverySettled,
  } = loaded;
  const { admission, notice, setNotice } = useDietHomeNotice(
    repository,
    active,
  );
  const visitCurrent = retained
    ? () => admission.current && ownsVisit()
    : undefined;
  const { busy, startAdd } = useDietHomeAdd({
    repository,
    session,
    actions,
    setNotice,
    visitCurrent,
    repositoryCurrent: () => admission.current,
  });
  const dayCanAct = () => canAct() && dayCurrent();
  const exportCurrent = () => admission.current && dayCanAct();
  const stampCurrent = () =>
    active &&
    photoRecoverySettled &&
    dietPhotoDateCurrent(session.getState(), input.state) &&
    exportCurrent();
  const meals = day.status === 'ready' ? day.day.meals : [];
  const photos = useDietHomePhotoPresentation(
    input,
    loaded,
    active,
    retained,
    dayCanAct,
  );
  const pendingUndo = input.state.pendingUndoMealId;
  const exporting = useDietHomeExport({
    admission,
    files: photos.files,
    meals,
    pendingUndoMealId: pendingUndo,
    canSelect:
      recoverySettled && day.status === 'ready' && day.day.hasAnyMeal && !busy,
    onNotice: setNotice,
    actionCurrent: retained ? exportCurrent : undefined,
    routeOwner: actions.ownership,
    date: input.state.date,
    deleteContext: selectedMealDeletionContext(
      repository,
      session,
      input.state,
      () =>
        active && exportCurrent() && actions.ownership?.isCurrent() !== false,
    ),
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
    if (recoverySettled && admission.current && dayCurrent())
      openMealDetail(session, name => actions.push(name), mealId, meals.length);
  });
  const onAdd = guard(() => startAdd().catch(() => undefined));
  useDietOverviewAddEffect(session, active, canAct, leaving, onAdd);
  const { undo, titleFocusKey, cardFocusKey } = useDietUndoFocus({
    session,
    repository,
    pendingUndo,
    date: input.state.date,
    settledRevision,
    meals,
    onFailed: () => setNotice({ message: t('diet.error.saveFailed') }),
  });
  const onUndo = guard(() =>
    undo(retained ? () => admission.current && canComplete() : undefined).catch(
      () => undefined,
    ),
  );
  const onExport = guard(exporting.rail.onSelect);
  const canFloat = useNavigationRouteFloatingHeaderAvailable('all');
  const sidebar = useDietHomeSidebar({
    floatingHomeActions: active && canFloat,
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
  const heading = (
    <DietHomeHeader
      busy={busy}
      canOpenMenu={guard(() => active && actions.ownership?.isCurrent())}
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
  );
  const floating = useNavigationRouteFloatingHeader(
    <View style={pageHeadingStyles.inset}>{heading}</View>,
    active && canFloat && !sidebar.hasDock,
  );
  return (
    <View
      style={[styles.container, floating && styles.floatingBody]}
      testID="diet-screen"
    >
      {floating ? null : heading}
      <DietDateHeader
        date={input.state.date}
        datesWithMeals={day.status === 'ready' ? day.day.datesWithMeals : []}
        onChange={guard(date => session.update({ date }))}
        today={localDateKey()}
      />
      {recoverySettled && (active || retained) ? (
        <DietDayClassificationSlot
          key={input.state.date}
          day={input.state.date}
          actions={actions}
          active={active}
          disabled={leaving || exporting.selecting}
          measureCurrent={canAct}
        />
      ) : null}
      <DietProgress adding={busy} exporting={exporting.preparing} />
      {notice ? <DietNotice notice={notice} onOpenMeal={openMeal} /> : null}
      {pendingUndo ? (
        <DietUndoBar
          mealId={pendingUndo}
          onUndo={onUndo}
          registerNavigationAction={sidebar.undoBarPublishes}
        />
      ) : null}
      {day.status !== 'ready' || meals.length === 0 ? (
        <DietHomeDayFallback
          status={day.status === 'ready' ? 'empty' : day.status}
          hasAnyMeal={day.status === 'ready' && day.day.hasAnyMeal}
          busy={busy}
          onRetry={guard(retry)}
          onAdd={onAdd}
        />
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
                  {...photos}
                  focusKey={cardFocusKey(stored.meal.id)}
                  key={stored.meal.id}
                  mediaCurrent={() => recoverySettled && stampCurrent()}
                  stampCurrent={stampCurrent}
                  stampSettledCurrent={dayCurrent}
                  stored={stored}
                  stampRepository={input.repository}
                  {...card}
                  onOpen={guard(card.onOpen)}
                  onSelectForExport={
                    card.onSelectForExport &&
                    guard(() => {
                      if (
                        !active ||
                        !dietPhotoDateCurrent(session.getState(), input.state)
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
