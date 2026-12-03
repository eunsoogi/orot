import {
  readOverviewNativeSceneIdentity,
  type OverviewNativeSceneIdentity,
} from '../../navigation/overviewNativeSceneAdmission';
import { sameInitialVisitScene } from './visitNativeSceneStamp';
import {
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { Appointment } from '@orot/domain';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import {
  admitOverviewVisit,
  isIneligibleOverviewVisit,
} from './overviewVisitAdmission';

type Read = 'loading' | 'empty' | 'error' | 'ineligible';
type Admission = Parameters<typeof admitOverviewVisit>[0];
type Inputs = {
  accessVersion: number;
  appointment: Appointment | null;
  canAccess: () => boolean;
  operations: OverviewVisitQuestionsOwner['operations'];
  receipt: string | undefined;
  retire: () => void;
  revision: number;
  activeId: number;
  epoch: RefObject<AbortController | undefined>;
  settledRead: RefObject<boolean>;
  admittedSession: RefObject<number | null | undefined>;
  nativeWitness: RefObject<ReturnType<typeof watchSavedReportNativeProtection>>;
  nativeAnchor: RefObject<OverviewNativeSceneIdentity | undefined>;
  live: RefObject<{
    current: (
      owner: AbortController | undefined,
      expected: Appointment,
    ) => boolean;
    loadAppointment: (expected: Appointment) => Promise<boolean>;
  }>;
  latest: RefObject<{ message: ReturnType<Admission['message']> }>;
  setAdmittedAppointment: Dispatch<SetStateAction<Appointment | undefined>>;
  setAdmittedReceipt: Dispatch<SetStateAction<string | undefined>>;
  setRead: Dispatch<SetStateAction<Read>>;
};

/** Preserve the exact admission and cancellation boundary for the selected
 * generated row independently of the foreground and presentation adapters. */
export function useOverviewGeneratedVisitRead({
  accessVersion,
  appointment,
  canAccess,
  operations,
  receipt,
  retire,
  revision,
  activeId,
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
}: Inputs) {
  useEffect(() => {
    if (!canAccess()) return;
    setAdmittedAppointment(undefined);
    setAdmittedReceipt(undefined);
    if (!appointment || isIneligibleOverviewVisit(appointment)) {
      nativeAnchor.current = undefined;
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
        const first = await readOverviewNativeSceneIdentity();
        if (!valid()) return;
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
        const last = await readOverviewNativeSceneIdentity();
        if (!valid()) return;
        if ((first || last) && !sameInitialVisitScene(first, last))
          return deny();
        nativeAnchor.current = sameInitialVisitScene(first, last)
          ? last
          : undefined;
        settledRead.current = outcome === 'current' && !!nativeAnchor.current;
        admittedSession.current = activeId;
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
    activeId,
    admittedSession,
    epoch,
    latest,
    live,
    nativeWitness,
    nativeAnchor,
    setAdmittedAppointment,
    setAdmittedReceipt,
    setRead,
    settledRead,
  ]);
}
