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
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';
import { useOverviewGeneratedVisitSelection } from './useOverviewGeneratedVisitSelection';
import {
  useOverviewVisitAction,
  useStableVisitAppointment,
} from './useOverviewVisitAction';
import { OverviewVisitQuestionsSection } from './OverviewVisitQuestionsSection';
import { OverviewWithheldVisitQuestions } from './OverviewWithheldVisitQuestions';
import { overviewWidgetBlocked } from './overviewWidgetBlocked';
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
  savedReload?: () => void,
) {
  const owner = useStableVisitAppointment(appointment);
  appointment = owner.current ?? null;
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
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
  // Check the sources that the new questions of one generated turn cite, only at
  // the end of an explicit generation. Saved questions are shown as saved, so
  // changed records of theirs never withdraw the new ones.
  const checkCitations = useCallback(async (shown?: DisplayMessage) => {
    const visit = shown?.visitQuestions;
    const turn = shown?.retainedTurnId;
    if (!visit || !turn) return true;
    const signal = actions.current.signal;
    const references = new Set(
      visit.review.items.flatMap(({ origin, question }) =>
        origin === 'candidate' ? question.citations : [],
      ),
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
      valid = false;
    }
    if (!valid && !signal.aborted) setWithdrawn(turn);
    return valid;
  }, []);
  // The conversation store applies every committed deletion to the turn: it
  // withdraws the turn only when its citations can depend on the deleted
  // rows, and an unnamed deletion withdraws it. The card performs no check of
  // its own, and a deletion does not abort an explicit generation.
  const keepOnDeletion = useCallback(() => {}, []);
  const access = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    () => true,
    actionsCurrent,
    false,
    keepOnDeletion,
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
  const eligible = !!appointment && !isIneligibleOverviewVisit(appointment);
  const matches = (expected: Appointment) =>
    !!owner.current && samePreparedVisit(owner.current, expected);
  const loadAppointment = (expected: Appointment) =>
    exactOverviewAppointment(operations.loadAppointment, expected);
  const canCreate = Boolean(
    eligible &&
    access.canPresentAction() &&
    prepare &&
    session &&
    canSelectConversationChoice(store, session, overviewChoiceOptions),
  );
  const [controller, action] = [actions.current, actionVersion.current];
  const canAct = (expected: Appointment) =>
    actionVersion.current === action &&
    !controller.signal.aborted &&
    access.canAct() &&
    store.getSnapshot().activeId === session?.id &&
    matches(expected);
  const { pending, start, failure, noEvidence, noSupportedTopic } =
    useOverviewVisitAction({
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
      clearFailure: () => setFailed(false),
      // A generation is complete only after its new turn's citations hold.
      // Read the store directly: the completed turn may not have rendered yet.
      async settle(previous) {
        const snapshot = store.getSnapshot();
        if (!session || snapshot.activeId !== session.id) return false;
        const selected = snapshot.sessions.find(item => item.id === session.id);
        const latestVisit = latestOverviewVisitMessage(
          selected?.messages,
          owner.current,
        );
        return latestVisit?.retainedTurnId === undefined ||
          latestVisit.retainedTurnId === previous
          ? false
          : checkCitations(latestVisit);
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
        onSavingChange={setSaving}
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
  // Questions need an appointment to prepare for. Without one, or with one
  // that cannot be prepared (ineligible) and has no saved questions, the card
  // is withheld; it returns as soon as such an appointment exists. A retained
  // appointment that is being read again keeps the card (no flicker).
  if (!appointment || (!eligible && !savedPreview))
    return <OverviewWithheldVisitQuestions status={read} />;
  return (
    <OverviewVisitQuestionsSection
      disabled={!canCreate || saving}
      blocked={
        canCreate
          ? undefined
          : overviewWidgetBlocked(store, session, access.canActForCurrentRender)
      }
      actionBusy={pending}
      generationFailed={failed}
      generationFailure={failure}
      generationNoEvidence={noEvidence}
      generationNoSupportedTopic={noSupportedTopic}
      onCreate={() => {
        if (!saving) start();
      }}
      onRetry={
        read === 'loading'
          ? () => {
              if (access.canActForCurrentRender()) savedReload?.();
            }
          : undefined
      }
      status={read}
      content={editor ?? savedPreview}
    />
  );
}
