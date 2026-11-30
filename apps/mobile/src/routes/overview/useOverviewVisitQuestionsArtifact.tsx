import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Appointment } from '@orot/domain';
import {
  admitOverviewVisit,
  exactOverviewAppointment,
  isIneligibleOverviewVisit,
  latestOverviewVisitMessage,
} from './overviewVisitAdmission';
import { OverviewVisitQuestionsEditor } from './OverviewVisitQuestionsEditor';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { useGeneratedReportAccess } from '../../generatedReports/useGeneratedReportAccess';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { selectOverviewVisitDisplayReceipt } from './overviewVisitDisplayReceipt';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';
import * as visitWidget from './OverviewArtifactWidget';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
export type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
export function useOverviewVisitQuestionsArtifact(
  {
    active,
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
) {
  const owner = useRef(appointment);
  owner.current = appointment;
  const epoch = useRef<AbortController | undefined>(undefined);
  const starting = useRef(false);
  const [revision, reload] = useReducer((value: number) => value + 1, 0);
  const [admittedAppointment, setAdmittedAppointment] = useState<
    Appointment | undefined
  >();
  const [read, setRead] = useState<
    'loading' | 'empty' | 'error' | 'ineligible'
  >('loading');
  const [pending, setPending] = useState(false);
  const [admittedReceipt, setAdmittedReceipt] = useState<string>();
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setAdmittedAppointment(undefined);
    setAdmittedReceipt(undefined);
    setRead('loading');
    reload();
  }, [retire]);
  const { canAccess, accessVersion } = useGeneratedReportAccess(
    active,
    ownership,
    invalidate,
    retire,
  );
  useOverviewVisitUnlock(active, canAccess, invalidate);
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const message = latestOverviewVisitMessage(session?.messages, appointment);
  const receipt = message?.retainedTurnId;
  const latest = useRef({ message, activeId: snapshot.activeId });
  latest.current = { message, activeId: snapshot.activeId };
  const current = (
    controller: AbortController | undefined,
    expected: Appointment,
  ) =>
    Boolean(
      controller &&
      epoch.current === controller &&
      !controller.signal.aborted &&
      canAccess() &&
      owner.current &&
      samePreparedVisit(owner.current, expected),
    );
  const loadAppointment = (expected: Appointment) =>
    exactOverviewAppointment(operations.loadAppointment, expected);
  const live = useRef({ current, loadAppointment });
  live.current = { current, loadAppointment };
  useEffect(() => {
    if (!canAccess()) return;
    setAdmittedAppointment(undefined);
    setAdmittedReceipt(undefined);
    if (!appointment || isIneligibleOverviewVisit(appointment)) {
      setRead(appointment ? 'ineligible' : 'empty');
      return;
    }
    const controller = new AbortController();
    epoch.current = controller;
    const valid = () => live.current.current(controller, appointment);
    const deny = () => {
      if (!valid()) return;
      retire();
      setAdmittedAppointment(undefined);
      setAdmittedReceipt(undefined);
      setRead('error');
    };
    const native = watchSavedReportNativeProtection(controller.signal, deny);
    setRead('loading');
    const check = async () => {
      try {
        if (!native) return;
        const outcome = await admitOverviewVisit({
          current: valid,
          confirm: native.confirm,
          appointment: () => live.current.loadAppointment(appointment),
          message: () => latest.current.message,
          receipt,
          signal: controller.signal,
        });
        if (outcome === 'denied') return deny();
        if (outcome === 'retired' || !valid()) return;
        setAdmittedAppointment(appointment);
        setAdmittedReceipt(outcome === 'current' ? receipt : undefined);
        setRead(outcome === 'current' ? 'empty' : 'error');
      } catch {
        deny();
      }
    };
    check();
    return () => {
      if (epoch.current === controller) retire();
      else controller.abort();
    };
  }, [
    accessVersion,
    appointment,
    canAccess,
    operations,
    receipt,
    retire,
    revision,
    snapshot.activeId,
  ]);
  const available = Boolean(
    appointment &&
    admittedAppointment &&
    samePreparedVisit(appointment, admittedAppointment) &&
    current(epoch.current, appointment),
  );
  const canCreate = Boolean(
    available &&
    prepare &&
    session &&
    canSelectConversationChoice(store, session),
  );
  const controller = epoch.current;
  const start = async () => {
    if (
      !canCreate ||
      !appointment ||
      !prepare ||
      !session ||
      starting.current ||
      !current(controller, appointment)
    )
      return;
    const native = watchSavedReportNativeProtection(
      controller!.signal,
      invalidate,
    );
    if (!native) return;
    starting.current = true;
    setPending(true);
    try {
      if (!(await native.confirm()) || !current(controller, appointment))
        return;
      if (!(await loadAppointment(appointment))) {
        if (current(controller, appointment)) invalidate();
        return;
      }
      if (!current(controller, appointment)) return;
      await startOverviewVisitQuestions({
        store,
        appointment,
        sessionId: session.id,
        prepare,
        current: () => current(controller, appointment),
      });
      if (current(controller, appointment)) {
        const settled = store
          .getSnapshot()
          .sessions.find(item => item.id === session.id);
        if (settled?.error) setRead('error');
      }
    } catch {
      if (current(controller, appointment)) setRead('error');
    } finally {
      native.dispose();
      starting.current = false;
      setPending(false);
    }
  };
  if (!canAccess()) return undefined;
  const settled =
    available && admittedReceipt === receipt && session && message;
  const displayed = selectOverviewVisitDisplayReceipt({
    pending,
    access: true,
    live:
      settled && receipt && appointment
        ? { mountedSession: session.id, turnId: receipt }
        : undefined,
    savedPreviewVisible: Boolean(savedPreview),
  });
  const editor =
    displayed?.role === 'live_generated' && settled && appointment ? (
      <OverviewVisitQuestionsEditor
        message={message}
        sessionId={session.id}
        store={store}
        operations={operations}
        current={() =>
          current(controller, appointment) &&
          latest.current.activeId === session.id &&
          latest.current.message?.retainedTurnId === receipt
        }
        revalidate={() => loadAppointment(appointment)}
        services={services}
        onOpenSource={onOpenSource}
        theme={theme}
        onRegenerate={start}
      />
    ) : displayed?.role === 'saved_local_preview' ? (
      savedPreview
    ) : undefined;
  return (
    <visitWidget.OverviewArtifactWidget
      intent="visit-questions"
      disabled={!canCreate || pending}
      onCreate={start}
      state={visitWidget.overviewVisitWidgetState(
        pending ? 'loading' : read,
        editor,
        displayed?.role === 'live_generated',
      )}
    />
  );
}
