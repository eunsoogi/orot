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
    publish(appointment: Appointment | null) {
      const revision = appointment && localEvidenceFingerprint(appointment);
      const owner: OverviewVisitSelection | null = appointment && {
        matches: candidate =>
          candidate.id === appointment.id &&
          localEvidenceFingerprint(candidate) === revision,
        current: () => selection === owner,
      };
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
  useLayoutEffect(() => owner?.publish(appointment), [owner, appointment]);
}
