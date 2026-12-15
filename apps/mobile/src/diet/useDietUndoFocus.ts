import { mealLocalDate } from '@orot/domain';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';
import { undoMealDelete } from './dietUndo';

import { useDietUndoBarFocus } from './dietUndoRemovalFocus';

type Target = {
  owner: DietSession;
  key: string;
  origin: string;
  mealId: string | null;
  date: string;
  revision: number;
};

export function useDietUndoFocus({
  session,
  repository,
  pendingUndo,
  date,
  settledRevision,
  meals,
  onFailed,
}: {
  readonly session: DietSession;
  readonly repository: DietRepository;
  readonly pendingUndo: string | null;
  readonly date: string;
  readonly settledRevision: number | undefined;
  readonly meals: readonly { readonly meal: { readonly id: string } }[];
  readonly onFailed: () => void;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const shown = useRef<{
    owner: DietSession;
    mealId: string;
    epoch: number;
  } | null>(null);
  const restoring = useRef(new WeakSet<DietSession>());
  const consumed = useRef<number>(-1);
  const expired = useRef<number>(-1);
  const currentSession = useRef(session);
  const moves = useRef(0);
  const offerEpoch = useRef(0);
  if (currentSession.current !== session) {
    // A remounted owner's offer can reuse the same meal ID and date without
    // inheriting the prior owner's shown/consumed callback generation.
    currentSession.current = session;
    offerEpoch.current++;
  }
  const renderedEpoch = offerEpoch.current;
  useLayoutEffect(() => {
    let previous = session.getState();
    return session.subscribe(() => {
      const next = session.getState();
      // Consuming an offer is expected; any later offer, even the same ID,
      // retires an old button callback before React renders it again.
      if (
        next.date !== previous.date ||
        (next.pendingUndoMealId &&
          next.pendingUndoMealId !== previous.pendingUndoMealId)
      )
        offerEpoch.current++;
      previous = next;
    });
  }, [session]);
  const ownedTarget = target?.owner === session ? target : null;
  const admitted = useDietUndoBarFocus(session, ownedTarget?.origin ?? null);

  const focusExpired = useCallback(
    (owner: DietSession, mealId: string, epoch: number, originDate: string) => {
      if (expired.current === epoch) return;
      expired.current = epoch;
      setTarget({
        owner,
        key: `expired:${++moves.current}`,
        origin: mealId,
        mealId: null,
        date: originDate,
        revision: 0,
      });
    },
    [],
  );

  useEffect(() => {
    const gone = shown.current;
    shown.current = pendingUndo
      ? { owner: session, mealId: pendingUndo, epoch: renderedEpoch }
      : null;
    if (pendingUndo) {
      setTarget(null);
    } else if (gone?.owner === session && consumed.current !== gone.epoch)
      focusExpired(session, gone.mealId, gone.epoch, date);
  }, [date, focusExpired, pendingUndo, renderedEpoch, session]);
  useEffect(() => setTarget(null), [date, session]);

  const undo = async (focusCurrent: () => boolean = () => true) => {
    const mealId = session.getState().pendingUndoMealId;
    if (
      !mealId ||
      mealId !== pendingUndo ||
      currentSession.current !== session ||
      restoring.current.has(session) ||
      renderedEpoch !== offerEpoch.current
    )
      return;
    const originDate = date;
    const epoch = offerEpoch.current;
    restoring.current.add(session);
    consumed.current = epoch;
    try {
      if (!(await undoMealDelete(session, repository))) {
        const remaining = session.getState();
        if (
          currentSession.current !== session ||
          offerEpoch.current !== epoch ||
          remaining.date !== originDate
        )
          return;
        // The old offer's failed write did not consume an Undo. If its timer
        // already removed the bar, the expiry effect may have skipped it.
        consumed.current = -1;
        if (remaining.pendingUndoMealId === null)
          focusExpired(session, mealId, epoch, originDate);
        if (focusCurrent()) onFailed();
        return;
      }
      const current = () =>
        focusCurrent() &&
        currentSession.current === session &&
        offerEpoch.current === epoch &&
        session.getState().date === originDate &&
        session.getState().pendingUndoMealId === null;
      if (!current()) return;
      // Wait for the list revision published by the durable restore, not an
      // unrelated refresh that may have settled while the write was pending.
      const revision = session.getState().revision;
      const stored = await repository.readMeal(mealId).catch(() => null);
      if (!current()) return;
      const onDay =
        stored !== null &&
        mealLocalDate(stored.meal.occurredAt, stored.meal.utcOffsetMinutes) ===
          originDate;
      setTarget({
        owner: session,
        key: `restored:${++moves.current}`,
        origin: mealId,
        mealId: onDay ? mealId : null,
        date: originDate,
        revision,
      });
    } finally {
      restoring.current.delete(session);
    }
  };

  const eligible =
    admitted && !pendingUndo && ownedTarget?.date === date ? ownedTarget : null;
  const stable =
    eligible &&
    (!eligible.mealId ||
      (settledRevision !== undefined && settledRevision >= eligible.revision))
      ? eligible
      : null;
  const displayedMeal =
    stable?.mealId && meals.some(stored => stored.meal.id === stable.mealId)
      ? stable.mealId
      : null;
  // A settled missing card chooses the title permanently; a later unrelated
  // query cannot steal focus back to the same restore.
  useEffect(() => {
    if (stable?.mealId && !displayedMeal)
      setTarget(previous =>
        previous === stable ? { ...previous, mealId: null } : previous,
      );
  }, [displayedMeal, stable]);

  return {
    undo,
    titleFocusKey: stable && !displayedMeal ? stable.key : null,
    cardFocusKey: (mealId: string) =>
      stable && displayedMeal === mealId ? stable.key : null,
  };
}
