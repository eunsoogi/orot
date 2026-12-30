import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { stageDay } from './dayPhotoLibrary';
import type { DayPhoto } from './mealPhotoNative';
import type { DietRepository } from './dietRepository';
import type { DietRouteActions } from './dietRouteActions';
import type { DietNoticeContent } from './DietNotice';
import { openDietReview, reviewNotOpenedNotice } from './dietReviewOpening';
import type {
  DayReviewIncomplete,
  DietReview,
  DietSession,
} from './dietSession';
import type { DietJobAccess } from './useDietJobAccess';
import type { useDayLifecycle } from './useDayLifecycle';

export type FailedDayPhoto = {
  readonly photo: DayPhoto;
  readonly number: number;
};

type Stage = Pick<
  Awaited<ReturnType<typeof stageDay>>,
  'drafts' | 'ids' | 'registered'
> & {
  failed: FailedDayPhoto[];
  incompleteClassification?: DayReviewIncomplete;
};

// Keep successful originals owned by the panel until Registration accepts them.
export function useDayImport(input: {
  day: string;
  repository: DietRepository;
  access: DietJobAccess;
  /** Ends the running job, as a real exit does. */
  halt: () => void;
  session: DietSession;
  withJob: ReturnType<typeof useDayLifecycle>['withJob'];
  active: () => boolean;
  close: () => void;
  saving: () => void;
  finished: (error: boolean) => void;
}) {
  const { repository, access, halt, session, withJob, active } = input;
  const pending = useRef<Stage | null>(null);
  /** The running copy has stored at least one photo. */
  const copied = useRef(false);
  const [failed, setFailed] = useState<FailedDayPhoto[]>([]);
  const [unopened, setUnopened] = useState<DietNoticeContent | null>(null);
  /** Drops any staged originals still owned by this hook on an exit or a new start. */
  const discard = useCallback(() => {
    const stage = pending.current;
    pending.current = null;
    setFailed([]);
    setUnopened(null);
    if (stage?.ids.length)
      repository.discardPhotos(stage.ids).catch(() => undefined);
  }, [repository]);
  // Every render's check reads the latest root, so the first one can stay.
  const dataRevoked = useRef(access.dataRevoked).current;
  const lostWithRepository = useRef(false);
  useEffect(() => {
    const tellUnusable = () =>
      session.update({ homeNotice: t('diet.day.photosUnusable') });
    // Only a changed repository runs this again while the screen stays open.
    if (lostWithRepository.current) tellUnusable();
    lostWithRepository.current = false;
    return () => {
      const held = pending.current !== null || copied.current;
      const revoked = dataRevoked();
      discard();
      halt();
      // Leaving the screen is the person's own choice and needs no notice.
      if (held && revoked) tellUnusable();
      else lostWithRepository.current = held;
    };
  }, [dataRevoked, discard, halt, session]);

  async function proceed(signal: AbortSignal) {
    const stage = pending.current;
    if (!stage) return;
    // Until the screen can open the review the panel still owns the files, so a
    // real exit during the wait discards them once through its own cleanup.
    await access.open(signal, actions => {
      if (pending.current === stage && active()) openStage(stage, actions);
    });
  }

  function openStage(stage: Stage, actions: DietRouteActions) {
    // Navigation can synchronously retire this route. Once push accepts the
    // draft, the review route owns its files; panel cleanup cannot discard them.
    pending.current = null;
    setFailed([]);
    setUnopened(null);
    input.close();
    if (!stage.drafts.length) {
      session.update({
        homeNotice: stage.registered
          ? t('diet.review.registered', { count: stage.registered })
          : t('diet.day.saveError'),
      });
      return;
    }
    const review: DietReview = {
      drafts: stage.drafts,
      registered: stage.registered,
      failures: stage.failed.map(() => 'failed' as const),
      ...(stage.incompleteClassification && {
        incompleteClassification: stage.incompleteClassification,
      }),
    };
    if (openDietReview(session, actions, review)) return;
    // The panel keeps the files and offers to open the same review again.
    pending.current = stage;
    setUnopened(reviewNotOpenedNotice(review, openPrepared));
  }

  const openPrepared = () => {
    withJob(
      job => proceed(job.signal),
      () => input.finished(true),
    ).catch(() => undefined);
  };

  // The first call shares the classifier's current job. Retry actions acquire
  // their own lease through withJob and retain only the same failed originals.
  async function prepare(
    photos: DayPhoto[],
    signal: AbortSignal,
    registered = 0,
    incompleteClassification?: DayReviewIncomplete,
  ) {
    if (signal.aborted || !active() || !photos.length) return;
    input.saving();
    const old = pending.current;
    const chosen = new Set(photos.map(photo => photo.assetLocalId));
    try {
      const next = await stageDay(
        input.day,
        photos,
        chosen,
        repository,
        signal,
        old?.drafts.flatMap(d => d.photos),
        (task, settled) => access.run(signal, task, settled),
        () => (copied.current = true),
      );
      // An exit always aborts the job, so nothing else may drop these photos.
      if (signal.aborted || pending.current !== old) {
        await repository.discardPhotos(next.ids);
        return;
      }
      const stillFailed = new Set(next.failed.map(p => p.assetLocalId));
      const remaining = old
        ? old.failed.filter(
            entry =>
              !chosen.has(entry.photo.assetLocalId) ||
              stillFailed.has(entry.photo.assetLocalId),
          )
        : next.failed.map((photo, index) => ({ photo, number: index + 1 }));
      pending.current = {
        drafts: next.drafts,
        failed: remaining,
        ids: [...(old?.ids ?? []), ...next.ids],
        registered: (old?.registered ?? registered) + next.registered,
        // Original-copy retry cannot change which photos the classifier checked.
        incompleteClassification:
          old?.incompleteClassification ?? incompleteClassification,
      };
      setFailed(remaining);
      if (remaining.length) input.finished(false);
      else await proceed(signal);
    } catch {
      if (!signal.aborted && active()) input.finished(true);
    } finally {
      copied.current = false;
    }
  }

  return {
    failed,
    ready: pending.current?.ids.length ?? 0,
    unopened,
    prepare,
    discard,
    retry: (items: DayPhoto[]) =>
      withJob(
        job => {
          const ids = new Set(items.map(photo => photo.assetLocalId));
          const photos =
            pending.current?.failed
              .map(entry => entry.photo)
              .filter(photo => ids.has(photo.assetLocalId)) ?? [];
          return prepare(photos, job.signal);
        },
        () => input.finished(true),
      ),
    proceed: () =>
      withJob(
        job => proceed(job.signal),
        () => input.finished(true),
      ),
  };
}
