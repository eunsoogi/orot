import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { stageDay } from './dayPhotoLibrary';
import type { DayPhoto } from './mealPhotoNative';
import type { DietRepository } from './dietRepository';
import type { DietRouteActions } from './dietRouteActions';
import type { DietReview, DietSession } from './dietSession';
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
};

// Keep successful originals owned by the panel until Registration accepts them.
export function useDayImport(input: {
  day: string;
  repository: DietRepository;
  actions: DietRouteActions;
  session: DietSession;
  withJob: ReturnType<typeof useDayLifecycle>['withJob'];
  active: () => boolean;
  close: () => void;
  saving: () => void;
  finished: (error: boolean) => void;
}) {
  const { repository, actions, session, withJob, active } = input;
  const pending = useRef<Stage | null>(null);
  const [failed, setFailed] = useState<FailedDayPhoto[]>([]);
  /** Drops any staged originals still owned by this hook when closing or backgrounding. */
  const discard = useCallback(() => {
    const stage = pending.current;
    pending.current = null;
    setFailed([]);
    if (stage?.ids.length)
      repository.discardPhotos(stage.ids).catch(() => undefined);
  }, [repository]);
  useEffect(() => discard, [discard]);

  async function proceed(signal: AbortSignal) {
    const stage = pending.current;
    if (!stage || !active() || signal.aborted) return;
    // Navigation can synchronously retire this route. Once push accepts the
    // draft, the review route owns its files; panel cleanup cannot discard them.
    pending.current = null;
    setFailed([]);
    if (!stage.drafts.length) {
      session.update({
        homeNotice: stage.registered
          ? t('diet.review.registered', { count: stage.registered })
          : t('diet.day.saveError'),
      });
      input.close();
      return;
    }
    input.close();
    const review: DietReview = {
      drafts: stage.drafts,
      registered: stage.registered,
      failures: stage.failed.map(() => 'failed' as const),
    };
    let accepted = false;
    try {
      session.update({ review });
      if (active() && !signal.aborted)
        accepted = Boolean(actions.push('diet-review'));
    } finally {
      if (!accepted) {
        if (session.getState().review === review)
          session.update({
            review: null,
            ...(active() && !signal.aborted
              ? { homeNotice: t('diet.day.selectAgain') }
              : {}),
          });
        await repository.discardPhotos(stage.ids);
      }
    }
  }

  // The first call shares the classifier's current job. Retry actions acquire
  // their own lease through withJob and retain only the same failed originals.
  async function prepare(
    photos: DayPhoto[],
    signal: AbortSignal,
    registered = 0,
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
      );
      if (signal.aborted || !active() || pending.current !== old) {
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
      };
      setFailed(remaining);
      if (remaining.length) input.finished(false);
      else await proceed(signal);
    } catch {
      if (!signal.aborted && active()) input.finished(true);
    }
  }

  return {
    failed,
    ready: pending.current?.ids.length ?? 0,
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
