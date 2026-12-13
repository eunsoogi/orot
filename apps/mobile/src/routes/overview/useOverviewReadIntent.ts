import { useCallback, useRef, useState, type RefObject } from 'react';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';

/** A real import can replace the shown snapshot without changing its loading chrome. */
export function useOverviewReadIntent(
  generation: RefObject<number>,
  currentRead: RefObject<'pending' | (() => boolean) | null>,
) {
  const [attempt, setAttempt] = useState(0);
  const intent = useRef({
    first: true,
    committed: false,
    proof: undefined as OverviewReadContinuity | undefined,
  });
  const retry = useCallback(
    (cause?: 'committed') => {
      intent.current.committed = cause === 'committed';
      currentRead.current = null;
      generation.current += 1;
      setAttempt(value => value + 1);
    },
    [currentRead, generation],
  );
  const accept = useCallback(
    (proof: OverviewReadContinuity | undefined, keep: boolean) =>
      acceptOverviewRead(intent.current, proof, keep),
    [],
  );
  return { attempt, retry, intent, accept };
}

/** A Steps-only error may show the previous exact snapshot as stale only
 * while both the old and new publications synchronously prove the current owner. */
function acceptOverviewRead(
  intent: ReturnType<typeof useOverviewReadIntent>['intent']['current'],
  proof: OverviewReadContinuity | undefined,
  mayRetain: boolean,
) {
  const keep =
    mayRetain &&
    intent.proof?.ownerCurrent?.() === true &&
    proof?.ownerCurrent?.() === true;
  intent.proof = proof;
  intent.first = false;
  return keep;
}
