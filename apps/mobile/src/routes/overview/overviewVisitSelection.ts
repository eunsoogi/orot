import { createContext, useContext, useLayoutEffect } from 'react';
import type { Appointment } from '@orot/storage';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';

export interface OverviewVisitSelection {
  matches(appointment: Appointment): boolean;
  current(): boolean;
}

/** One mounted dashboard owner. No appointment data or lease enters model input. */
export function createOverviewVisitSelection() {
  let selection: OverviewVisitSelection | null = null;
  return {
    capture: () => selection,
    publish(id: Appointment['id'] | null, revision: string | null) {
      const owner: OverviewVisitSelection | null =
        revision !== null
          ? {
              matches: candidate =>
                candidate.id === id &&
                localEvidenceFingerprint(candidate) === revision,
              current: () => selection === owner,
            }
          : null;
      selection = owner;
      return () => {
        if (selection === owner) selection = null;
      };
    },
  };
}

export const OverviewVisitSelectionContext = createContext<ReturnType<
  typeof createOverviewVisitSelection
> | null>(null);

export function usePublishOverviewVisitSelection(
  appointment: Appointment | null,
) {
  const owner = useContext(OverviewVisitSelectionContext);
  const id = appointment?.id ?? null;
  const revision = appointment && localEvidenceFingerprint(appointment);
  // A fresh SQLite object alone does not retire the visible row. Owner or exact
  // value changes still clean up the prior lease, as does an actual unmount.
  useLayoutEffect(() => owner?.publish(id, revision), [owner, id, revision]);
}
