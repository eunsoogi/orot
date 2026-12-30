import type { Appointment } from '@orot/domain';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import { loadVisitQuestionsContext } from './visitQuestionsContextLoader';

/** Preparation loads the appointment and local services, not model-selected records.
 * Keep outbound search and model dispatch outside this overlap-safe phase. */
export async function prepareVisitRouteContext(
  appointmentId: string,
  signal: AbortSignal,
) {
  const { prepareUpcomingVisitQuestionContext } =
    await loadVisitQuestionsContext();
  if (signal.aborted) return { status: 'cancelled' as const };
  return prepareUpcomingVisitQuestionContext({
    now: new Date().toISOString(),
    appointmentId,
    signal,
    maxEvidenceItems: DEFAULT_MULTI_AGENT_BUDGET.maxEvidenceItems - 3,
  });
}

/** A selected appointment must not silently become a different visit or revision. */
export function samePreparedVisit(current: Appointment, expected: Appointment) {
  return (
    current.id === expected.id &&
    localEvidenceFingerprint(current) === localEvidenceFingerprint(expected)
  );
}
