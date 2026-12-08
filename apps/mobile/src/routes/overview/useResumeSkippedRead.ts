import { useCallback, useEffect, useRef } from 'react';

/** #3260: a saved-report read skipped because its route did not own the data
 * yet (a card mounted before its route became current) must start once the
 * route owns it. Saved-report access keeps pending reads across visibility
 * changes, so nothing else restarts a read that never began, and the card
 * stayed on its loading copy for good. `skip(value)` records whether this
 * read was skipped for that reason and returns `value`; every `owners`
 * check must pass before it resumes. */
export function useResumeSkippedRead(
  resume: () => void,
  ...owners: readonly (() => boolean)[]
) {
  const skipped = useRef(false);
  useEffect(() => {
    if (!skipped.current || !owners.every(owns => owns())) return;
    skipped.current = false;
    resume();
  });
  return useCallback((value: boolean) => (skipped.current = value), []);
}
