import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietNotice, type DietNoticeContent } from './DietNotice';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { prepareDietMenuAnalysis } from './dietMenuAnalysisStart';
import { announceMealsSaved } from './dietPrompts';
import {
  alreadyRegisteredNotice,
  failureNotice,
  mealIdsFor,
} from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import { useDietRepository, useDietSession } from './dietSession';
import { dietErrorMessage } from './mealPhotoAdd';
import { useMealPhotoFiles } from './MealPhotoView';
import { takeStampNotice } from './mealStampNotice';
import {
  canMergeWithPrevious,
  mergeWithPrevious,
  splitMealDraft,
  type MealDraft,
} from './mealRegistration';
import { MealReviewDraft } from './MealReviewDraft';
import { openMealDetail } from './dietMealNavigation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/**
 * 등록 확인 for two or more album photos (SPEC 5.1): photos taken within 30 minutes of each
 * other are suggested as one meal of up to five photos. The person splits or merges, then
 * saves. Leaving without saving discards the new files; nothing is written to the database.
 * A successful save shows a confirmation alert and then returns to the 식단 list; a failed save
 * keeps the unsaved meals on screen with the error so the person can try again.
 */
export function MealReviewRoute({
  actions,
}: {
  readonly actions: DietRouteActions;
}) {
  const repository = useDietRepository();
  const analysis = useDietMenuAnalysis();
  const [state, session] = useDietSession();
  // The screen keeps its own copy so clearing the session after saving does not blank it.
  const [review] = useState(state.review);
  const [drafts, setDrafts] = useState<readonly MealDraft[]>(
    review?.drafts ?? [],
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const saveLocked = useRef(false);
  // A failed save reads as an error; the duplicate photo notice keeps the warning tone.
  const [notice, setNotice] = useState<ReviewNotice | null>(null);
  const handled = useRef(false);
  const ids = drafts.flatMap(draft => draft.photos.map(photo => photo.id));
  const files = useMealPhotoFiles(repository, ids);
  const latestIds = useRef(ids);
  latestIds.current = ids;

  useEffect(
    () => () => {
      session.update({ review: null });
      if (handled.current) return;
      // Unsaved photos stay outside the database; their files go now or at the next launch.
      repository.discardPhotos(latestIds.current).catch(() => undefined);
    },
    [repository, session],
  );
  useNavigationLeaveStateRegistration({
    canLeave: !saving,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: saving,
    revision: Number(saving),
    inputRevision: 0,
  });

  const save = async () => {
    // State updates land on the next render, so a ref blocks a second tap in the same frame.
    if (saveLocked.current) return;
    saveLocked.current = true;
    setSaving(true);
    setNotice(null);
    let stored = false;
    let deferred: string | null = null;
    let mealIds: readonly string[] = [];
    try {
      const result = await repository.saveDrafts(
        drafts,
        mealIdsFor(drafts),
        new Date().toISOString(),
      );
      handled.current = true;
      session.changed({ review: null });
      if (result.status === 'already_registered') {
        // Meals saved before the duplicate stay saved; the rest of the files were discarded.
        setDrafts([]);
        setNotice(alreadyRegisteredNotice(result.mealId));
        return;
      }
      stored = true;
      mealIds = result.mealIds;
      deferred = takeStampNotice(repository);
      setSaved(true);
    } catch (error) {
      // Meals stored before the failure stay stored, so only the rest stays on screen for a
      // retry. Their photo files remain until the retry stores them or the screen is left.
      const storedCount = savedMealIdsOf(error).length;
      if (storedCount > 0) session.changed();
      setDrafts(current => current.slice(storedCount));
      setNotice({ message: dietErrorMessage(error), tone: 'danger' });
    } finally {
      setSaving(false);
      // After a successful save the lock stays on, so the same meals are never stored twice.
      if (!stored) saveLocked.current = false;
    }
    if (!stored) return;
    // With analysis the alert comes after it, from the analysis screen that replaces this one.
    const current = () => actions.ownership?.isCurrent() !== false;
    const analyze = await prepareDietMenuAnalysis(
      analysis,
      session,
      { mealIds, trigger: 'registration', next: 'saved', homeNotice: deferred },
      current,
    );
    if (!current()) return;
    if (analyze) {
      actions.replace('diet-menu-analysis');
      return;
    }
    // The leave guard refuses to go back while `saving` is registered, so the return waits
    // until the saving state is cleared and the person has confirmed the alert.
    await announceMealsSaved(mealIds.length);
    await actions.onBack();
    // The home stays mounted under this screen, so it takes the notice once it is back on top.
    if (deferred) session.update({ homeNotice: deferred });
  };

  if (!review || (drafts.length === 0 && !notice))
    return (
      <View style={styles.container} testID="diet-review-screen">
        <Text style={styles.missing}>{t('diet.detail.missing')}</Text>
      </View>
    );

  const failed = failureNotice(review.failures);
  return (
    <View style={styles.container} testID="diet-review-screen">
      <PageHeading testID="diet-review-title">
        {t('diet.review.title')}
      </PageHeading>
      {review.registered > 0 ? (
        <DietNotice
          notice={{
            message: t('diet.review.registered', { count: review.registered }),
          }}
        />
      ) : null}
      {failed ? <DietNotice notice={{ message: failed }} /> : null}
      {notice ? (
        <DietNotice
          notice={notice}
          tone={notice.tone}
          onOpenMeal={mealId =>
            openMealDetail(session, name => actions.replace(name), mealId)
          }
        />
      ) : null}
      {drafts.map((draft, index) => (
        <MealReviewDraft
          canMerge={canMergeWithPrevious(drafts, index)}
          disabled={saving || saved}
          draft={draft}
          files={files}
          index={index}
          key={draft.key}
          onMerge={() =>
            setDrafts(current => mergeWithPrevious(current, index))
          }
          onSplit={photoIndex =>
            setDrafts(current => splitMealDraft(current, index, photoIndex))
          }
        />
      ))}
      {drafts.length > 0 ? (
        <AppButton
          busy={saving}
          disabled={saved}
          onPress={() => {
            // Not returned: the save keeps running while the completion alert waits.
            save().catch(() => undefined);
          }}
          testID="diet-review-save"
          title={t('diet.review.save')}
        />
      ) : null}
    </View>
  );
}

type ReviewNotice = DietNoticeContent & { readonly tone?: 'danger' };

/** Meals `saveDrafts` stored before it threw; the repository attaches them to the error. */
function savedMealIdsOf(error: unknown): readonly string[] {
  const ids = (error as { savedMealIds?: unknown } | null)?.savedMealIds;
  return Array.isArray(ids) ? ids : [];
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.lg,
    paddingBottom: appSpacing.xxl,
    ...pageHeadingStyles.inset,
  },
  missing: { color: appColors.secondary, fontSize: appFontSizes.body },
});
