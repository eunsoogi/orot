import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { DietNotice, type DietNoticeContent } from './DietNotice';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import {
  checkThroughInterruptions,
  prepareDietMenuAnalysis,
} from './dietMenuAnalysisStart';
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
import { useDietJobAccess } from './useDietJobAccess';
import { useMealReviewDrafts } from './useMealReviewDrafts';
import { useMealReviewAlbumRetry } from './useMealReviewAlbumRetry';
import { MealReviewGrid } from './MealReviewGrid';
import { openMealDetail } from './dietMealNavigation';
import { dayReviewIncompleteMessage } from './dayReviewIncompleteMessage';
import { mealReviewStyles as styles } from './mealReviewStyles';

/**
 * 등록 확인 for two or more album photos (SPEC 5.1): photos taken within 30 minutes of each
 * other are suggested as one meal. The person splits or merges, then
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
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const saveLocked = useRef(false);
  const retrying = useRef(false);
  const current = () => actions.ownership?.isCurrent() !== false;
  // Leaving the app or a lock after the save only delays the check that follows it.
  const access = useDietJobAccess(actions);
  const {
    drafts,
    current: currentDrafts,
    manuallyEdited,
    replace,
    merge,
    split,
  } = useMealReviewDrafts(
    review?.drafts ?? [],
    () => !saveLocked.current && !retrying.current && current(),
  );
  // A failed save reads as an error; the duplicate photo notice keeps the warning tone.
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
  const handled = useRef(false);
  const retry = useMealReviewAlbumRetry(
    review?.albumRetry,
    repository,
    access,
    { current: currentDrafts, manuallyEdited, replace },
    () => !saveLocked.current && current(),
    retrying,
    setNotice,
  );
  const ids = drafts.flatMap(draft => draft.photos.map(photo => photo.id));
  const files = useMealPhotoFiles(repository, ids);

  useEffect(
    () => () => {
      session.update({ review: null });
      if (handled.current) return;
      // Unsaved photos stay outside the database; their files go now or at the next launch.
      const remaining = currentDrafts.current.flatMap(draft =>
        draft.photos.map(photo => photo.id),
      );
      repository.discardPhotos(remaining).catch(() => undefined);
    },
    [repository, session, currentDrafts],
  );
  useNavigationLeaveStateRegistration({
    canLeave: !saving && !retry.busy,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: saving || retry.busy,
    revision: Number(saving || retry.busy),
    inputRevision: 0,
  });

  const save = async () => {
    // State updates land on the next render, so a ref blocks a second tap in the same frame.
    const pending = currentDrafts.current;
    if (saveLocked.current || retrying.current || !current() || !pending.length)
      return;
    saveLocked.current = true;
    setSaving(true);
    setNotice(null);
    let stored = false;
    let deferred: string | null = null;
    let mealIds: readonly string[] = [];
    try {
      const result = await repository.saveDrafts(
        pending,
        mealIdsFor(pending),
        new Date().toISOString(),
      );
      handled.current = true;
      retry.release();
      session.changed({ review: null });
      if (result.status === 'already_registered') {
        // Meals saved before the duplicate stay saved; the rest of the files were discarded.
        replace([]);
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
      replace(pending.slice(storedCount));
      setNotice({ message: dietErrorMessage(error), tone: 'danger' });
    } finally {
      setSaving(false);
      // After a successful save the lock stays on, so the same meals are never stored twice.
      if (!stored) saveLocked.current = false;
    }
    if (!stored) return;
    const { signal } = new AbortController();
    // With analysis the alert comes after it, from the analysis screen that replaces this one.
    const gate = await prepareDietMenuAnalysis(
      checkThroughInterruptions(analysis, access, signal),
      session,
      { mealIds, trigger: 'registration', next: 'saved', homeNotice: deferred },
      () => access.ready(signal),
    );
    if (gate?.status === 'ready') {
      const request = session.getState().analysis;
      let opened = false;
      await access.open(signal, latest => {
        opened = Boolean(latest.replace('diet-menu-analysis'));
      });
      if (opened) return;
      // A request without its screen would start by itself on a later visit.
      if (session.getState().analysis === request)
        session.update({ analysis: null });
    }
    if (!(await access.ready(signal))) return;
    // The leave guard refuses to go back while `saving` is registered, so the return waits
    // until the saving state is cleared and the person has confirmed the alert.
    await announceMealsSaved(mealIds.length);
    let back: Promise<unknown> | undefined;
    await access.open(signal, latest => {
      back = latest.onBack();
    });
    await back;
    // The home stays mounted under this screen, so it takes the notice once it is back on top.
    if (deferred) session.update({ homeNotice: deferred });
  };

  if (!review || (drafts.length === 0 && !notice))
    return (
      <View style={styles.container} testID="diet-review-screen">
        <Text style={styles.missing}>{t('diet.detail.missing')}</Text>
      </View>
    );

  const failed = review.albumRetry
    ? retry.notice
    : failureNotice(review.failures, review.failedPositions);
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
      {failed ? (
        <DietNotice notice={{ message: failed, retryActions: retry.actions }} />
      ) : null}
      {review.incompleteClassification ? (
        <DietNotice
          notice={{
            message: dayReviewIncompleteMessage(
              review.incompleteClassification,
            ),
          }}
        />
      ) : null}
      {notice ? (
        <DietNotice
          notice={notice}
          tone={notice.tone}
          onOpenMeal={mealId =>
            openMealDetail(session, name => actions.replace(name), mealId)
          }
        />
      ) : null}
      <MealReviewGrid
        drafts={drafts}
        files={files}
        current={current}
        disabled={saving || saved || retry.busy}
        onMerge={merge}
        onSplit={split}
      />
      {drafts.length > 0 ? (
        <AppButton
          busy={saving}
          disabled={saved || retry.busy}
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

/** Meals `saveDrafts` stored before it threw; the repository attaches them to the error. */
function savedMealIdsOf(error: unknown): readonly string[] {
  const ids = (error as { savedMealIds?: unknown } | null)?.savedMealIds;
  return Array.isArray(ids) ? ids : [];
}
