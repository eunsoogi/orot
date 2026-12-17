import { useEffect, useMemo, useRef, useState } from 'react';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import type { DietRepository } from './dietRepository';
import { useDietSession } from './dietSession';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { createRecentDietDays } from './useRecentDietDays';

/**
 * Loads display URLs for the given photo ids; missing files are absent from the map.
 * The lookup runs again after every stored change (session revision), not only when the
 * ids change, so the screen always reflects the files that exist now (#3247).
 */
export function useMealPhotoFiles(
  repository: DietRepository,
  ids: readonly string[],
  enabled = true,
  retained?: {
    readonly revision: number;
    readonly enabled: boolean;
    readonly current: () => boolean;
  },
  recent?: {
    readonly day: string;
    readonly cache: ReturnType<typeof createRecentDietDays>;
  },
): Record<string, MealPhotoFiles> | null {
  const [found, setFound] = useState<{
    repository: DietRepository;
    key: string;
    revision: number;
    files: Record<string, MealPhotoFiles>;
  }>();
  const [{ revision: liveRevision }] = useDietSession();
  const revision = retained?.revision ?? liveRevision;
  const allowed = enabled && (retained?.enabled ?? true);
  const currentOwner = useRef(retained?.current);
  currentOwner.current = retained?.current;
  const last = useRef(found);
  last.current = found;
  const key = ids.join(',');
  const cache = recent?.cache;
  const date = recent?.day;
  const ticket = useMemo(
    () => ({ repository, key, revision, cache, date }),
    [repository, key, revision, cache, date],
  );
  const liveTicket = useRef(ticket);
  liveTicket.current = ticket;
  const cached = date ? cache?.files(date) : undefined;
  useEffect(() => {
    if (!allowed || cached) return;
    const previous = last.current;
    // Resume a dispatch deferred while covered, but never reread a settled
    // map simply because the same retained day becomes visible again.
    if (
      currentOwner.current &&
      previous?.repository === repository &&
      previous.key === key &&
      previous.revision === revision
    )
      return;
    const finish = (files: Record<string, MealPhotoFiles>) => {
      setFound({ repository, key, revision, files });
    };
    return pendingPresentationRead(
      async signal => {
        if (liveTicket.current !== ticket || currentOwner.current?.() === false)
          return;
        const files = await repository.photoFiles(key ? key.split(',') : []);
        if (
          !signal.aborted &&
          liveTicket.current === ticket &&
          currentOwner.current?.() !== false
        ) {
          if (date) cache?.putFiles(date, files);
          finish(files);
        }
      },
      () => {
        if (liveTicket.current === ticket) finish({});
      },
      true,
    );
  }, [repository, key, revision, allowed, cached, cache, date, ticket]);
  if (!enabled) return null;
  return (
    cached ??
    (found?.repository === repository &&
    found.key === key &&
    (!recent || found.revision === revision)
      ? found.files
      : null)
  );
}
