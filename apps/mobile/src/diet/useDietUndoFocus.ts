import { mealLocalDate } from '@orot/domain';
import { useEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';
import { undoMealDelete } from './dietUndo';

type Target = { readonly key: string; readonly mealId: string | null };

/**
 * Where VoiceOver goes when the undo bar leaves the 식단 home (#3388 design). The bar takes
 * focus when it shows (`DietUndoBar`). After "실행 취소" focus goes to the restored meal's
 * card, or to the home title when that meal is on another day; when the period runs out it
 * goes to the home title. A screen cannot read where VoiceOver is, so the bar counts as
 * focused for as long as it shows.
 */
export function useDietUndoFocus({
  session,
  repository,
  pendingUndo,
  date,
  onFailed,
}: {
  readonly session: DietSession;
  readonly repository: DietRepository;
  readonly pendingUndo: string | null;
  readonly date: string;
  readonly onFailed: () => void;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const shown = useRef<string | null>(null);
  const restoring = useRef<string | null>(null);
  const moves = useRef(0);
  useEffect(() => {
    const gone = shown.current;
    shown.current = pendingUndo;
    if (pendingUndo || !gone || restoring.current === gone) return;
    setTarget({ key: `expired:${++moves.current}`, mealId: null });
  }, [pendingUndo]);
  // A card that shows again on another visit to its day does not take focus again.
  useEffect(() => setTarget(null), [date]);

  const undo = async (focusCurrent: () => boolean = () => true) => {
    const mealId = session.getState().pendingUndoMealId;
    restoring.current = mealId;
    if (!(await undoMealDelete(session, repository))) {
      if (focusCurrent()) onFailed();
      return;
    }
    if (!focusCurrent()) return;
    if (!mealId) return;
    const stored = await repository.readMeal(mealId).catch(() => null);
    if (!focusCurrent()) return;
    const onDay =
      stored !== null &&
      mealLocalDate(stored.meal.occurredAt, stored.meal.utcOffsetMinutes) ===
        session.getState().date;
    setTarget({
      key: `restored:${++moves.current}`,
      mealId: onDay ? mealId : null,
    });
  };
  return {
    undo,
    titleFocusKey: target && !target.mealId ? target.key : null,
    cardFocusKey: (mealId: string) =>
      target?.mealId === mealId ? target.key : null,
  };
}
