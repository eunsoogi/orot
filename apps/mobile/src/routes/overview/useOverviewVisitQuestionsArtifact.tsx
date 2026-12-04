import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Appointment } from '@orot/domain';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import {
  exactOverviewAppointment,
  isIneligibleOverviewVisit,
  latestOverviewVisitMessage,
} from './overviewVisitAdmission';
import { OverviewVisitQuestionsEditor } from './OverviewVisitQuestionsEditor';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { useOverviewGeneratedVisitSelection } from './useOverviewGeneratedVisitSelection';
import {
  useOverviewVisitAction,
  useStableVisitAppointment,
} from './useOverviewVisitAction';
import * as visitWidget from './OverviewArtifactWidget';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
export type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';

/** Present the generated Visit Questions turn straight from the in-memory
 * conversation store. Displaying it performs no read: there is no appointment
 * reload, citation revalidation or app-lifecycle admission before or after an
 * ordinary return. The store remains the authority for the turn itself
 * (deletion, hiding and session changes update its snapshot), and appointment
 * edits arrive as a new owner appointment. Only explicit actions (regenerate,
 * save) still confirm the exact appointment at the moment they write. */
export function useOverviewVisitQuestionsArtifact(
  {
    active,
    actionsCurrent,
    ownership,
    appointment,
    store,
    prepare,
    services,
    onOpenSource,
    theme,
    operations = defaultVisitQuestionRouteOperations,
  }: OverviewVisitQuestionsOwner,
  savedPreview?: ReactElement,
  savedPending = false,
) {
  const owner = useStableVisitAppointment(appointment);
  appointment = owner.current ?? null;
  const [failed, setFailed] = useState(false);
  // One action scope per mounted owner; retiring the route aborts in-flight
  // actions but never hides content that is already shown.
  const actions = useRef(new AbortController());
  const retire = useCallback(() => {
    actions.current.abort();
    actions.current = new AbortController();
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setFailed(false);
  }, [retire]);
  // Turns whose cited sources a committed deletion actually removed.
  const [withdrawn, setWithdrawn] = useState<string>();
  const live = useRef<{ message?: DisplayMessage }>({});
  // Check the cited sources of one generated turn. This runs only at the end
  // of an explicit generation or for a committed deletion that names no
  // records, never because the card is shown again. The card stays while it
  // runs, and a check that cannot finish (`keepOnError`) does not withdraw.
  const checkCitations = useCallback(
    async (shown?: DisplayMessage, keepOnError = false) => {
      const visit = shown?.visitQuestions;
      const turn = shown?.retainedTurnId;
      if (!visit || !turn) return true;
      const signal = actions.current.signal;
      const references = new Set(
        visit.review.items.flatMap(item => item.question.citations),
      );
      let valid = true;
      try {
        for (const reference of references) {
          if (signal.aborted) return true;
          if (!(await visit.validateSource(reference, signal))) {
            valid = false;
            break;
          }
        }
      } catch {
        valid = keepOnError;
      }
      if (!valid && !signal.aborted) setWithdrawn(turn);
      return valid;
    },
    [],
  );
  // A deletion that names its records is applied by the conversation store,
  // which withdraws the turn only when its citations depend on them.
  const checkDeletedSources = useCallback(
    (_origin: unknown, deletedIds?: ReadonlySet<string>) => {
      if (deletedIds) return;
      checkCitations(live.current.message, true).catch(() => {});
    },
    [checkCitations],
  );
  const access = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    () => true,
    actionsCurrent,
    false,
    checkDeletedSources,
  );
  const { actionVersion } = access;
  const appointmentId = appointment?.id;
  useEffect(() => setFailed(false), [appointmentId]);
  // Display follows whether the route still exists, not which owner object
  // admitted it: replacing or re-rendering the owner is not a data change.
  const routeOwner = useRef(ownership);
  routeOwner.current = ownership;
  const routeExists = useCallback(
    () =>
      (routeOwner.current?.isRetained?.() ??
        routeOwner.current?.isCurrent()) !== false,
    [],
  );
  const { session, message, receipt, latest } =
    useOverviewGeneratedVisitSelection(store, appointment, routeExists);
  live.current = { message };
  const eligible = !!appointment && !isIneligibleOverviewVisit(appointment);
  const matches = (expected: Appointment) =>
    !!owner.current && samePreparedVisit(owner.current, expected);
  const loadAppointment = (expected: Appointment) =>
    exactOverviewAppointment(operations.loadAppointment, expected);
  const canCreate = Boolean(
    eligible &&
    access.canAct() &&
    prepare &&
    session &&
    canSelectConversationChoice(store, session),
  );
  const [controller, action] = [actions.current, actionVersion.current];
  const canAct = (expected: Appointment) =>
    actionVersion.current === action &&
    !controller.signal.aborted &&
    access.canAct() &&
    matches(expected);
  const { pending, start } = useOverviewVisitAction({
    appointment,
    prepare,
    session,
    store,
    allowed: canCreate,
    current: canAct,
    signal: controller.signal,
    loadAppointment,
    invalidate,
    failed: () => setFailed(true),
    // A generation is complete only after its new turn's citations hold.
    // Read the store directly: the completed turn may not have rendered yet.
    settle: () => {
      const snapshot = store.getSnapshot();
      const selected = snapshot.sessions.find(
        item => item.id === snapshot.activeId,
      );
      return checkCitations(
        latestOverviewVisitMessage(selected?.messages, owner.current),
      );
    },
  });
  const removed = !!receipt && withdrawn === receipt;
  // While an explicit generation settles, keep showing what was there before.
  const startReceipt = useRef<string | undefined>(undefined);
  if (!pending) startReceipt.current = receipt;
  const settling = pending && receipt !== startReceipt.current;
  const editor =
    eligible &&
    !removed &&
    !settling &&
    routeExists() &&
    session &&
    message &&
    appointment ? (
      <OverviewVisitQuestionsEditor
        message={message}
        sessionId={session.id}
        store={store}
        operations={operations}
        current={() =>
          canAct(appointment) &&
          latest.current.activeId === session.id &&
          latest.current.message?.retainedTurnId === receipt
        }
        revalidate={() => loadAppointment(appointment)}
        services={services}
        onOpenSource={onOpenSource}
        theme={theme}
        onRegenerate={start}
        regenerating={pending}
      />
    ) : undefined;
  const read = !appointment
    ? 'empty'
    : !eligible
      ? 'ineligible'
      : failed || removed
        ? 'error'
        : savedPending
          ? 'loading'
          : 'empty';
  return (
    <visitWidget.OverviewArtifactWidget
      intent="visit-questions"
      disabled={!canCreate}
      actionBusy={pending}
      onCreate={start}
      state={visitWidget.visitState(
        read,
        editor ?? savedPreview,
        Boolean(editor),
      )}
    />
  );
}
