import type { Appointment } from '@orot/domain';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import {
  isIneligibleOverviewVisit,
  latestOverviewVisitMessage,
} from './overviewVisitAdmission';
import {
  readOverviewNativeSceneIdentity,
  waitForOverviewNativeScene,
  type OverviewNativeSceneIdentity,
} from '../../navigation/overviewNativeSceneAdmission';
import { sameRetainedVisitScene } from './visitNativeSceneStamp';

type Witness = { confirm(mode: 'retained'): Promise<boolean> };

/** UIKit readiness is not a protection grant: recheck the original owner's
 * native witness after the ready event, then exact route/selection again. */
export async function reproveOverviewVisit(
  owner: AbortController | undefined,
  witness: Witness | undefined,
  ownerCurrent: () => boolean,
  admitted: OverviewNativeSceneIdentity | undefined,
  retire: () => void,
  verifiedEmpty = false,
) {
  if (!owner) return verifiedEmpty && ownerCurrent();
  if (!witness || !admitted) return false;
  const { signal } = owner;
  const current = () => !signal.aborted && ownerCurrent();
  try {
    if (
      !current() ||
      !(await waitForOverviewNativeScene(signal, current)) ||
      !current() ||
      !(await witness.confirm('retained')) ||
      !current()
    )
      return false;
    const resumed = await readOverviewNativeSceneIdentity();
    if (!current()) return false;
    if (
      resumed &&
      (resumed.window !== admitted.window || resumed.lock !== admitted.lock)
    )
      retire();
    return sameRetainedVisitScene(admitted, resumed);
  } catch {
    return false;
  }
}

/** Reprove the generated receipt without opening the appointment repository. */
export function ownsGeneratedVisitReproof(
  store: ConversationSessions,
  appointment: Appointment | null,
  admitted: Appointment | undefined,
  sessionId: number | null | undefined,
  receipt: string | undefined,
  hasProtectedRead: boolean,
) {
  if (!hasProtectedRead)
    return !appointment || isIneligibleOverviewVisit(appointment);
  if (
    !appointment ||
    !admitted ||
    !samePreparedVisit(appointment, admitted) ||
    isIneligibleOverviewVisit(appointment)
  )
    return false;
  const live = store.getSnapshot();
  if (live.activeId !== sessionId) return false;
  const session = live.sessions.find(row => row.id === live.activeId);
  return (
    latestOverviewVisitMessage(session?.messages, appointment)
      ?.retainedTurnId === receipt
  );
}

export function sameAdmittedOverviewVisit(
  appointment: Appointment | null | undefined,
  expected: Appointment,
) {
  return (
    !!appointment &&
    samePreparedVisit(appointment, expected) &&
    !isIneligibleOverviewVisit(expected)
  );
}
