import { useEffect } from 'react';
import type { DietSession } from './dietSession';

export function useDietOverviewAddEffect(
  session: DietSession,
  active: boolean,
  canAct: () => boolean,
  leaving: boolean,
  onAdd: () => void,
) {
  useEffect(() => {
    if (
      !active ||
      !canAct() ||
      leaving ||
      !session.getState().pendingOverviewAdd
    )
      return;
    // Consume before opening the picker so cancel/back or an effect replay cannot reopen it.
    session.update({ pendingOverviewAdd: false });
    onAdd();
  });
}
