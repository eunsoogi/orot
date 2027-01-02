import { DietDayClassificationSlot } from './DietDayClassificationSlot';
import { dietHomeStyles as styles } from './dietHomeStyles';
import { useDietHomeTabAuthority } from './useDietHomeTabAuthority';
import { PageHeading } from '../layout/PageHeading';
import { dayNutritionTotals } from '@orot/domain';
import { useDietOverviewAddEffect } from './useDietOverviewAddEffect';
import { View } from 'react-native';
import { t } from '../i18n';
import { DietHomeDayFallback } from './DietHomeEmpty';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietDateHeader } from './DietDateHeader';
import { DietMealGrid } from './DietMealGrid';
import { DietNutritionSummary } from './DietNutritionSummary';
import { DietNotice, DietProgress } from './DietNotice';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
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
import { useDietDeletionNotice } from './useDietDeletionNotice';
import { openMealDetail } from './dietMealNavigation';

/** Date, meal cards and photo export for the Diet tab. */
export function DietHomeRoute({
  actions,
  active = true,
}: Readonly<{ actions: DietRouteActions; active?: boolean }>) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  const { input, guard, canAct, ownsVisit, retained } = useDietHomeTabAuthority(
    active,
    repository,
    state,
  );
  const loaded = useDietHomeDay(input, retained ? session : undefined, canAct);
  const {
    state: day,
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
  const { busy, startAdd, operationId, cancel } = useDietHomeAdd({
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
  const exporting = useDietHomeExport({
    admission,
    files: photos.files,
    meals,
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
  const onAdd = guard((origin?: string) =>
    startAdd(origin).catch(() => undefined),
  );
  useDietOverviewAddEffect(session, active, canAct, leaving, onAdd);
  const { titleFocusKey, announce } = useDietDeletionNotice(
    session,
    state,
    active,
  );
  useDietHomeSidebar({
    addBusy: busy,
    onAdd: () => onAdd('diet-add'),
    exportRail: {
      ...exporting.rail,
      onSelect: guard(exporting.rail.onSelect),
      onExport: guard(exporting.rail.onExport),
      onCancel: guard(exporting.rail.onCancel),
    },
  });
  return (
    <View style={styles.container} testID="diet-screen">
      <PageHeading
        accessibilityFocusKey={titleFocusKey}
        onAccessibilityFocus={announce}
        testID="diet-title"
      >
        {t('diet.title')}
      </PageHeading>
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
      <DietProgress
        adding={busy}
        operationId={operationId}
        cancel={cancel}
        exporting={exporting.preparing}
      />
      {notice ? <DietNotice notice={notice} onOpenMeal={openMeal} /> : null}
      {day.status !== 'ready' || meals.length === 0 ? (
        <DietHomeDayFallback
          status={day.status === 'ready' ? 'empty' : day.status}
          hasAnyMeal={day.status === 'ready' && day.day.hasAnyMeal}
          busy={busy}
          onRetry={guard(retry)}
          onAdd={() => onAdd('diet-empty-add')}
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
