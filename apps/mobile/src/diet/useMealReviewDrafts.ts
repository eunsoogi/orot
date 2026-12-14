import { useLayoutEffect, useRef, useState } from 'react';
import {
  canMergeWithPrevious,
  mergeWithPrevious,
  splitMealDraft,
  type MealDraft,
} from './mealRegistration';

/** A queued UI event owns captured neighbors, not an index that can now mean another meal. */
export function useMealReviewDrafts(
  initial: readonly MealDraft[],
  canEdit: () => boolean,
) {
  const [drafts, setDrafts] = useState(initial);
  const current = useRef(drafts);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function replace(next: readonly MealDraft[]) {
    current.current = next;
    setDrafts(next);
  }
  return {
    drafts,
    current,
    replace,
    merge(index: number, before: MealDraft, after: MealDraft) {
      const live = current.current;
      if (
        !mounted.current ||
        !canEdit() ||
        live[index - 1] !== before ||
        live[index] !== after ||
        !canMergeWithPrevious(live, index)
      )
        return;
      replace(mergeWithPrevious(live, index));
    },
    split(index: number, draft: MealDraft, photoIndex: number) {
      const live = current.current;
      if (
        !mounted.current ||
        !canEdit() ||
        live[index] !== draft ||
        photoIndex <= 0 ||
        photoIndex >= draft.photos.length
      )
        return;
      replace(splitMealDraft(live, index, photoIndex));
    },
  };
}
