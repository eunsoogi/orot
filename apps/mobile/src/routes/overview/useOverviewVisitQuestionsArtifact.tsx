import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Appointment } from '@orot/domain';
import {
  admitOverviewVisit,
  exactOverviewAppointment,
  isIneligibleOverviewVisit,
  latestOverviewVisitMessage,
} from './overviewVisitAdmission';
import {
  OverviewVisitQuestionsEditor,
  canShieldRetainedVisit,
} from './OverviewVisitQuestionsEditor';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { reproveWatchedReport } from '../../navigation/confirmRetainedNativeForeground';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import {
  useOverviewVisitAction,
  useStableVisitAppointment,
} from './useOverviewVisitAction';
import * as visitWidget from './OverviewArtifactWidget';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
export type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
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
) {
  const owner = useStableVisitAppointment(appointment);
  appointment = owner.current;
  const epoch = useRef<AbortController | undefined>(undefined);
  const settledRead = useRef(false);
  const nativeWitness =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const [revision, reload] = useReducer((value: number) => value + 1, 0);
  const [admittedAppointment, setAdmittedAppointment] = useState<Appointment>();
  const [read, setRead] = useState<
    'loading' | 'empty' | 'error' | 'ineligible'
  >('loading');
  const [admittedReceipt, setAdmittedReceipt] = useState<string>();
  const admittedSession = useRef<number | null | undefined>(undefined);
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settledRead.current = false;
    nativeWitness.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setAdmittedAppointment(undefined);
    setAdmittedReceipt(undefined);
    setRead('loading');
    reload();
  }, [retire]);
  const access = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    () => settledRead.current,
    () => reproveWatchedReport(epoch.current, nativeWitness.current, true),
    actionsCurrent,
  );
  const { canAccess, canPresent, accessVersion, actionVersion } = access;
  useEffect(() => subscribeAppointmentChanges(invalidate), [invalidate]);
  useOverviewVisitUnlock(active, canAccess, invalidate, settledRead);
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
      samePreparedVisit(owner.current, expected) &&
      !isIneligibleOverviewVisit(expected),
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
      settledRead.current = true;
      setRead(appointment ? 'ineligible' : 'empty');
      return;
    }
    const controller = new AbortController();
    epoch.current = controller;
    const valid = () => live.current.current(controller, appointment);
    const deny = () => {
      if (epoch.current !== controller || controller.signal.aborted) return;
      retire();
      setAdmittedAppointment(undefined);
      setAdmittedReceipt(undefined);
      setRead('error');
    };
    const native = watchSavedReportNativeProtection(
      controller.signal,
      deny,
      undefined,
      () => settledRead.current,
    );
    nativeWitness.current = native;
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
        settledRead.current = outcome === 'current';
        admittedSession.current = snapshot.activeId;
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
    access.canAct() &&
    prepare &&
    session &&
    canSelectConversationChoice(store, session),
  );
  const [controller, action] = [epoch.current, actionVersion.current] as const;
  const canAct = (expected: Appointment) =>
    actionVersion.current === action &&
    access.canAct() &&
    current(controller, expected);
  const { pending, start } = useOverviewVisitAction({
    appointment,
    prepare,
    session,
    store,
    allowed: canCreate,
    current: canAct,
    signal: controller?.signal,
    loadAppointment,
    invalidate,
    failed: () => setRead('error'),
  });
  const retained =
    active &&
    canShieldRetainedVisit &&
    canPresent() &&
    appointment === admittedAppointment &&
    admittedSession.current === snapshot.activeId;
  const settled =
    (available || retained) && receipt && admittedReceipt === receipt;
  const editor =
    settled && session && message && appointment ? (
      <OverviewVisitQuestionsEditor
        message={message}
        enabled={available && access.canAct()}
        showBody={available}
        onCovered={() => {
          if (epoch.current === controller) invalidate();
        }}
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
  if (!editor && !savedPreview && !canAccess()) return undefined;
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
