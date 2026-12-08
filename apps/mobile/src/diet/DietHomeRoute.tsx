import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { GlassIconButton } from '../layout/GlassIconButton';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietDateHeader } from './DietDateHeader';
import { DietNotice, type DietNoticeContent } from './DietNotice';
import { askToRetrySave } from './dietPrompts';
import { registerAddedPhotos } from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { DietUndoBar } from './DietUndoBar';
import { undoMealDelete } from './dietUndo';
import { MealCard } from './MealCard';
import { useMealPhotoFiles } from './MealPhotoView';
import { useDietDay } from './useDietDay';
import { useDietPhotoAdd } from './useDietPhotoAdd';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/**
 * The 식단 tab root (SPEC 3, DESIGN_SPEC area 2): date navigation with a week strip, the
 * day's meals in time order, and "사진 추가". Nutrition totals, day classification and
 * selection mode arrive in later PRs.
 */
export function DietHomeRoute({
  actions,
}: {
  readonly actions: DietRouteActions;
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
  // Saving the added photos, including a retry question, outlasts `add.busy`: the add buttons
  // and leaving stay locked until the photos are saved or given up.
  const [saving, setSaving] = useState(false);
  const adding = useRef(false);
  const mounted = useRef(true);
  const busy = add.busy || saving;
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
  const meals = day.status === 'ready' ? day.day.meals : [];
  const files = useMealPhotoFiles(
    repository,
    meals.flatMap(stored => stored.photos.map(photo => photo.id)),
  );
  useNavigationLeaveStateRegistration({
    canLeave: !busy,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: busy,
    revision: Number(busy),
    inputRevision: 0,
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const openMeal = (mealId: string) => {
    session.update({ openMealId: mealId });
    actions.push('diet-meal');
  };

  const startAdd = async () => {
    // State updates land on the next render, so a ref blocks a second tap in the same frame.
    if (adding.current) return;
    adding.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const outcome = await add.run();
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
      );
      if (!mounted.current) {
        // A meal stored after the home went away still refreshes the other screens, and a
        // review nobody can open any more gives its new files up.
        if (step.kind === 'saved') session.changed();
        if (step.kind === 'review')
          await repository.discardPhotos(
            step.review.drafts.flatMap(draft => draft.photos.map(p => p.id)),
          );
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
    } finally {
      adding.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const pendingUndo = state.pendingUndoMealId;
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
      <View style={styles.header}>
        <PageHeading style={styles.title} testID="diet-title">
          {t('diet.title')}
        </PageHeading>
        <GlassIconButton
          accessibilityLabel={t('diet.addPhotoLabel')}
          accessibilityRole="button"
          accessibilityState={{ busy }}
          disabled={busy}
          onPress={() => startAdd().catch(() => undefined)}
          // The native control has no intrinsic size; Yoga would collapse it to 0×0.
          style={styles.add}
          symbolName="plus"
          testID="diet-add"
        />
      </View>
      <DietDateHeader
        date={state.date}
        datesWithMeals={day.status === 'ready' ? day.day.datesWithMeals : []}
        onChange={date => session.update({ date })}
        today={today}
      />
      {notice ? <DietNotice notice={notice} onOpenMeal={openMeal} /> : null}
      {pendingUndo ? (
        <DietUndoBar
          mealId={pendingUndo}
          onUndo={() =>
            undoMealDelete(session, repository).then(restored => {
              if (!restored) setNotice({ message: t('diet.error.saveFailed') });
            })
          }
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
              key={stored.meal.id}
              onOpen={() => openMeal(stored.meal.id)}
              stored={stored}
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
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    justifyContent: 'space-between',
  },
  title: { flexShrink: 1 },
  add: { borderRadius: appRadii.full, height: 44, width: 44 },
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
