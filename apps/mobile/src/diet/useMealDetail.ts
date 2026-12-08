import type { MealEntry } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { useCallback, useEffect, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';
import { dietErrorMessage } from './mealPhotoAdd';

export type MealDetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly stored: StoredMeal };

/**
 * Loads the open meal and writes edits. Every write bumps the session revision, so the
 * home list and this screen both reload; a failed write keeps the stored meal unchanged.
 */
export function useMealDetail(
  repository: DietRepository,
  session: DietSession,
  mealId: string | null,
  revision: number,
) {
  const [state, setState] = useState<MealDetailState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    if (!mealId) {
      setState({ status: 'missing' });
      return;
    }
    repository
      .readMeal(mealId)
      .then(
        stored =>
          current &&
          setState(
            stored ? { status: 'ready', stored } : { status: 'missing' },
          ),
      )
      .catch(() => current && setState({ status: 'error' }));
    return () => {
      current = false;
    };
  }, [repository, mealId, revision, attempt]);

  /** Runs one write; resolves false and shows the error when it fails. */
  const write = useCallback(
    async (operation: () => Promise<void>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await operation();
        session.changed();
        return true;
      } catch (caught) {
        setError(dietErrorMessage(caught));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [session],
  );

  const save = useCallback(
    (meal: MealEntry) => write(() => repository.updateMeal(meal)),
    [repository, write],
  );

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt(value => value + 1);
  }, []);

  return { state, busy, error, setError, write, save, retry };
}
