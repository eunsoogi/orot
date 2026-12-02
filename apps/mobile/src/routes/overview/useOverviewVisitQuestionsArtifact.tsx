import type { OverviewNativeSceneIdentity } from '../../navigation/overviewNativeSceneAdmission';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Appointment } from '@orot/domain';
import {
  exactOverviewAppointment,
  isIneligibleOverviewVisit,
} from './overviewVisitAdmission';
import {
  OverviewVisitQuestionsEditor,
  canShieldRetainedVisit,
} from './OverviewVisitQuestionsEditor';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import type { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import {
  ownsGeneratedVisitReproof,
  reproveOverviewVisit,
  sameAdmittedOverviewVisit,
} from './reproveOverviewVisit';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { useOverviewGeneratedVisitRead } from './useOverviewGeneratedVisitRead';
import { useOverviewGeneratedVisitSelection } from './useOverviewGeneratedVisitSelection';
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
  const nativeAnchor = useRef<OverviewNativeSceneIdentity | undefined>(
    undefined,
  );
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
    nativeAnchor.current = undefined;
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
    () => {
      const held = epoch.current;
      return reproveOverviewVisit(
        held,
        nativeWitness.current,
        () =>
          active &&
          ownership?.isCurrent() !== false &&
          settledRead.current &&
          epoch.current === held &&
          ownsGeneratedVisitReproof(
            store,
            owner.current,
            admittedAppointment,
            admittedSession.current,
            admittedReceipt,
            !!held,
          ),
        nativeAnchor.current,
        true,
      );
    },
    actionsCurrent,
  );
  const { canAccess, canPresent, accessVersion, actionVersion } = access;
  useEffect(() => subscribeAppointmentChanges(invalidate), [invalidate]);
  useOverviewVisitUnlock(active, canAccess, invalidate, settledRead);
  const { snapshot, session, message, receipt, latest } =
    useOverviewGeneratedVisitSelection(store, appointment, canAccess);
  const current = (
    controller: AbortController | undefined,
    expected: Appointment,
  ) =>
    Boolean(
      controller &&
      epoch.current === controller &&
      !controller.signal.aborted &&
      canAccess() &&
      sameAdmittedOverviewVisit(owner.current, expected),
    );
  const loadAppointment = (expected: Appointment) =>
    exactOverviewAppointment(operations.loadAppointment, expected);
  const live = useRef({ current, loadAppointment });
  live.current = { current, loadAppointment };
  useOverviewGeneratedVisitRead({
    accessVersion,
    appointment,
    canAccess,
    operations,
    receipt,
    retire,
    revision,
    activeId: snapshot.activeId,
    epoch,
    settledRead,
    admittedSession,
    nativeWitness,
    nativeAnchor,
    live,
    latest,
    setAdmittedAppointment,
    setAdmittedReceipt,
    setRead,
  });
  const available =
    !!appointment &&
    sameAdmittedOverviewVisit(admittedAppointment, appointment) &&
    current(epoch.current, appointment);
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
