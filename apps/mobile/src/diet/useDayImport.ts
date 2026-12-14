import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { t } from '../i18n';
import {
  persistDayExclusions,
  stageDay,
  type ExcludedDayPhoto,
} from './dayPhotoLibrary';
import type { DayPhoto } from './mealPhotoNative';
import type { DietRepository } from './dietRepository';
import type { DietRouteActions } from './dietRouteActions';
import type { DietSession } from './dietSession';

export type FailedDayPhoto = {
  readonly photo: DayPhoto;
  readonly number: number;
};

type Stage = Omit<Awaited<ReturnType<typeof stageDay>>, 'failed'> & {
  failed: FailedDayPhoto[];
  excluded: readonly ExcludedDayPhoto[];
};

// Keep successful originals owned by the panel until the review route accepts them.
export function useDayImport(input: {
  day: string;
  repository: DietRepository;
  actions: DietRouteActions;
  session: DietSession;
  controller: RefObject<AbortController>;
  locked: RefObject<boolean>;
  registered: number;
  active: () => boolean;
  close: () => void;
  saving: () => void;
  finished: (error: boolean) => void;
}) {
  const { repository, actions, session, controller, locked, active } = input;
  const pending = useRef<Stage | null>(null);
  const [failed, setFailed] = useState<FailedDayPhoto[]>([]);
  /** Drops any staged originals owned by this hook when the sheet closes or backgrounds. */
  const discard = useCallback(() => {
    const stage = pending.current;
    pending.current = null;
    setFailed([]);
    if (stage?.ids.length)
      repository.discardPhotos(stage.ids).catch(() => undefined);
  }, [repository]);
  useEffect(() => discard, [discard]);

  async function proceed() {
    const stage = pending.current;
    if (!stage || !active() || controller.current.signal.aborted) return;
    if (stage.drafts.length) {
      session.update({
        review: {
          drafts: stage.drafts,
          registered: input.registered + stage.registered,
          failures: stage.failed.map(() => 'failed' as const),
        },
      });
      if (!actions.push('diet-review')) {
        session.update({ review: null, homeNotice: t('diet.day.selectAgain') });
        await repository.discardPhotos(stage.ids);
      } else {
        await persistDayExclusions(stage.excluded);
      }
    } else {
      await persistDayExclusions(stage.excluded);
      session.update({
        homeNotice: stage.registered
          ? t('diet.review.registered', { count: stage.registered })
          : t('diet.day.excluded'),
      });
    }
    pending.current = null;
    input.close();
  }

  async function prepare(photos: DayPhoto[], chosen: Set<string>) {
    if (locked.current || !active()) return;
    locked.current = true;
    input.saving();
    const { signal } = controller.current;
    const old = pending.current;
    try {
      const next = await stageDay(
        input.day,
        photos,
        chosen,
        repository,
        signal,
        old?.drafts.flatMap(d => d.photos),
      );
      if (signal.aborted || !active()) {
        await repository.discardPhotos(next.ids);
        return;
      }
      const stillFailed = new Set(next.failed.map(p => p.assetLocalId));
      // Preserve initial failure numbers and ordering across partial retries.
      const remaining: FailedDayPhoto[] = old
        ? old.failed.filter(
            entry =>
              !chosen.has(entry.photo.assetLocalId) ||
              stillFailed.has(entry.photo.assetLocalId),
          )
        : next.failed.map((photo, index) => ({ photo, number: index + 1 }));
      pending.current = {
        ...next,
        failed: remaining,
        excluded: old ? old.excluded : next.excluded,
        ids: [...(old?.ids ?? []), ...next.ids],
        registered: (old?.registered ?? 0) + next.registered,
      };
      setFailed(remaining);
      if (remaining.length) input.finished(false);
      else await proceed();
    } catch {
      if (!signal.aborted) input.finished(true);
    } finally {
      locked.current = false;
    }
  }
  return {
    failed,
    ready: pending.current?.ids.length ?? 0,
    prepare,
    discard,
    retry: (items: DayPhoto[]) =>
      prepare(items, new Set(items.map(p => p.assetLocalId))),
    proceed: () => {
      if (!locked.current) return proceed();
    },
  };
}
