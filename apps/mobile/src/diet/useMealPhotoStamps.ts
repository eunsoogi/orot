import type { StoredMeal } from '@orot/storage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { MealPhotoStampResult } from './mealPhotoNative';
import { mealPhotoStampKey } from './mealPhotoStamps';
import { hasMealPhotoStamps } from './stampedDietRepository';

/** How long making stamped copies may take before reporting a slow stamp attempt. */
export const STAMP_PREPARING_DELAY_MS = 300;

export interface MealPhotoStamps {
  /** Per photo id; null while the copies are being made or when they cannot be made. */
  readonly results: Record<string, MealPhotoStampResult> | null;
  /** True once making the copies has taken longer than the preparing delay. */
  readonly slow: boolean;
  readonly pending: boolean;
  readonly failed: boolean;
}

/** Keep visible stamped pixels bound to one repository and exact photo revision. */
export function useMealPhotoStamps(
  repository: DietRepository,
  stored: StoredMeal,
  {
    enabled = true,
    photoId,
    current,
    retainSettled,
    revision,
  }: {
    enabled?: boolean;
    photoId?: string;
    current?(): boolean;
    retainSettled?(): boolean;
    revision?: number;
  } = {},
): MealPhotoStamps {
  const request = JSON.stringify([
    revision,
    stored.photos
      .filter(photo => !photoId || photo.id === photoId)
      .map(photo => [photo.id, mealPhotoStampKey(photo, stored.meal)]),
  ]);
  const [state, setState] = useState<{
    readonly request: string;
    readonly repository?: DietRepository;
    readonly results: Record<string, MealPhotoStampResult> | null;
    readonly slow: boolean;
    readonly done: boolean;
  }>({ request: '', results: null, slow: false, done: false });
  const canStamp = hasMealPhotoStamps(repository);
  const eligible = enabled && current?.() !== false;
  const latest = useRef({
    stored,
    current,
    request,
    repository,
    eligible,
    state,
  });
  latest.current = { stored, current, request, repository, eligible, state };
  useEffect(() => {
    let active = true;
    const stillCurrent = () => {
      const live = latest.current;
      return (
        active &&
        live.eligible &&
        live.request === request &&
        live.repository === repository &&
        live.current?.() !== false
      );
    };
    if (!canStamp || !eligible || !stillCurrent()) return;
    const settled = latest.current.state;
    if (
      settled.done &&
      settled.request === request &&
      settled.repository === repository
    )
      return;
    // A reload of the same meal keeps what is shown; a new time or photo set starts over.
    setState(previous =>
      previous.request === request && previous.repository === repository
        ? previous
        : { request, repository, results: null, slow: false, done: false },
    );
    const timer = setTimeout(() => {
      if (stillCurrent())
        setState(previous =>
          previous.request === request &&
          previous.repository === repository &&
          !previous.done
            ? { ...previous, slow: true }
            : previous,
        );
    }, STAMP_PREPARING_DELAY_MS);
    repository
      .stampedPhotos(latest.current.stored, photoId)
      .then(
        results =>
          stillCurrent() &&
          setState({ request, repository, results, slow: false, done: true }),
      )
      .catch(
        () =>
          stillCurrent() &&
          setState({
            request,
            repository,
            results: null,
            slow: false,
            done: true,
          }),
      )
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [repository, canStamp, request, eligible, photoId]);
  const sameRequest =
    state.request === request && state.repository === repository;
  // A resolved native read is not proof its pixels were previously presented:
  // the completion and an inactive transition can share a React commit.
  const committed = useRef<typeof state | null>(null);
  const ownsPresentation = retainSettled?.() === true;
  useLayoutEffect(() => {
    if (!sameRequest || !ownsPresentation || retainSettled?.() !== true) {
      committed.current = null;
    } else if (state.done && eligible && current?.() !== false) {
      committed.current = state;
    }
  });
  const retained = committed.current === state && ownsPresentation;
  const matched = sameRequest && (eligible || retained);
  const pending = eligible && canStamp && (!sameRequest || !state.done);
  return {
    results: matched ? state.results : null,
    slow: matched && state.slow,
    pending,
    failed:
      (eligible && !canStamp) || (matched && state.done && !state.results),
  };
}
