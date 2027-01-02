import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  exactOverviewAppointment,
  isExpectedVisit,
  isIneligibleOverviewVisit,
  sameVisitAppointment,
  type ExpectedVisit,
} from './overviewVisitAdmission';
import { overviewVisitMessageReceipt } from './overviewVisitDisplayReceipt';
import { OverviewVisitQuestionsEditor } from './OverviewVisitQuestionsEditor';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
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
import {
  overviewCreateUndecided,
  possibilityCreateBlocked,
} from './possibilityCreateBlocked';
import { useHeldCreatePress } from './useHeldCreatePress';
import { useOverviewVisitSettlement } from './overviewVisitSettlement';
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
  const activeSessionId = session?.id;
  useEffect(() => setFailed(false), [appointmentId, activeSessionId]);
  const settlement = useOverviewVisitSettlement(appointment, store);
  const eligible = !!appointment && !isIneligibleOverviewVisit(appointment);
  const loadAppointment = (...expected: ExpectedVisit) =>
    exactOverviewAppointment(operations.loadAppointment, ...expected);
  const canCreate = Boolean(
    eligible &&
    access.canPresentAction() &&
    prepare &&
    session &&
    canSelectConversationChoice(store, session, overviewChoiceOptions),
  );
  const [controller, action] = [actions.current, actionVersion.current];
  const canAct = (...expected: ExpectedVisit) =>
    actionVersion.current === action &&
    !controller.signal.aborted &&
    access.canAct() &&
    store.getSnapshot().activeId === session?.id &&
    isExpectedVisit(owner.current, ...expected);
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
      loadAppointmentById: id =>
        operations.loadAppointment(new Date(Date.now()).toISOString(), id),
      invalidate,
      failed: () => setFailed(true),
      clearFailure: () => setFailed(false),
      captureSettlement: (expectedAppointment, sessionId) =>
        settlement.capture({
          sessionId,
          appointment: expectedAppointment,
          action: controller.signal,
          presentation: access.capturePresentation(),
        }),
    });
  const undecided = Boolean(
    eligible &&
    access.canPresentAction() &&
    prepare &&
    overviewCreateUndecided(store, session),
  );
  const { held, hold } = useHeldCreatePress({
    store,
    kind: 'visit-questions',
    subject: appointmentId,
    present: access.canAct(),
    ready: canCreate && !saving && access.canAct(),
    blocked:
      !eligible ||
      (!canCreate && Boolean(possibilityCreateBlocked(store, session))),
    start,
    fail: () => setFailed(true),
  });
  // While an explicit generation settles, keep showing what was there before.
  const startReceipt = useRef<string | undefined>(undefined);
  if (!pending) startReceipt.current = receipt;
  const settling = pending && receipt !== startReceipt.current;
  const editor =
    eligible &&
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
          canAct(appointment, sameVisitAppointment) &&
          latest.current.activeId === session.id &&
          (latest.current.message
            ? overviewVisitMessageReceipt(latest.current.message)
            : undefined) === receipt
        }
        revalidate={() => loadAppointment(appointment, sameVisitAppointment)}
        services={services}
        onOpenSource={onOpenSource}
        theme={theme}
        onRegenerate={start}
        regenerating={pending}
        onSavingChange={setSaving}
      />
    ) : undefined;
  const retainedFailure =
    !failed && session?.overviewVisitFailure?.appointmentId === appointment?.id
      ? session?.overviewVisitFailure?.text
      : undefined;
  const effectiveFailed = failed || Boolean(retainedFailure);
  const effectiveFailure = failure ?? retainedFailure;
  const read = !appointment
    ? 'empty'
    : !eligible
      ? 'ineligible'
      : effectiveFailed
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
      disabled={!(canCreate || undecided) || saving}
      blocked={
        canCreate
          ? undefined
          : overviewWidgetBlocked(store, session, access.canActForCurrentRender)
      }
      actionBusy={pending || held}
      generationFailed={effectiveFailed}
      generationFailure={effectiveFailure}
      generationNoEvidence={noEvidence}
      generationNoSupportedTopic={noSupportedTopic}
      onCreate={() => {
        if (saving) return;
        if (canCreate) start();
        else {
          setFailed(false);
          if (session) store.setOverviewVisitFailure(session.id, undefined);
          hold();
        }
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
