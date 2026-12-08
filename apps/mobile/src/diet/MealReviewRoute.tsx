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
import { failureNotice, mealIdsFor } from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import { useDietRepository, useDietSession } from './dietSession';
import { dietErrorMessage } from './mealPhotoAdd';
import { useMealPhotoFiles } from './MealPhotoView';
import {
  canMergeWithPrevious,
  mergeWithPrevious,
  splitMealDraft,
  type MealDraft,
} from './mealRegistration';
import { MealReviewDraft } from './MealReviewDraft';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/**
 * 등록 확인 for two or more album photos (SPEC 5.1): photos taken within 30 minutes of each
 * other are suggested as one meal of up to five photos. The person splits or merges, then
 * saves. Leaving without saving discards the new files; nothing is written to the database.
 */
export function MealReviewRoute({
  actions,
}: {
  readonly actions: DietRouteActions;
}) {
  const repository = useDietRepository();
  const [state, session] = useDietSession();
  // The screen keeps its own copy so clearing the session after saving does not blank it.
  const [review] = useState(state.review);
  const [drafts, setDrafts] = useState<readonly MealDraft[]>(
    review?.drafts ?? [],
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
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
    setSaving(true);
    setNotice(null);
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
        setNotice({
          message: t('diet.alreadyRegistered'),
          existingMealId: result.mealId,
        });
        return;
      }
      await actions.onBack();
    } catch (error) {
      // The repository already discarded the unsaved files, so this review cannot be retried.
      handled.current = true;
      session.changed({ review: null });
      setDrafts([]);
      setNotice({ message: dietErrorMessage(error) });
    } finally {
      setSaving(false);
    }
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
          onOpenMeal={mealId => {
            session.update({ openMealId: mealId });
            actions.replace('diet-meal');
          }}
        />
      ) : null}
      {drafts.map((draft, index) => (
        <MealReviewDraft
          canMerge={canMergeWithPrevious(drafts, index)}
          disabled={saving}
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
          onPress={() => save().catch(() => undefined)}
          testID="diet-review-save"
          title={t('diet.review.save')}
        />
      ) : null}
    </View>
  );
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
