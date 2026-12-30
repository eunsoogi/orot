import { createContext, useContext, useEffect, useMemo } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { AppointmentRepository } from '@orot/storage';
import type { DailyReportContextRequest } from '@orot/domain';
import { AppointmentReminderCoordinator } from './reminderCoordinator';
import { appointmentReminderPort } from './nativeReminderBridge';
import { withAppointmentReminders } from './reminderRepository';
import { inheritAppointmentRepositoryOwner } from '../storage/appointmentRepositoryOwner';
import {
  publishAppointmentChange,
  withAppointmentChangeEvents,
} from '../appointments/appointmentChangeEvents';
import { subscribeChangedRecords } from '../storage/conversationChangeEvents';
import { defaultReminderAppointmentLoader } from './appointmentReminderDefaultLoader';
export { defaultReminderAppointmentLoader } from './appointmentReminderDefaultLoader';
import type { AppointmentReminderTarget } from './reminderPlan';
import type { DailyReminderEntry } from './dailyReminderDelivery';
import type { DailyReportConversationIntent } from '../aiFeatures/integration/conversationIntent';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { createDailyReportFeature } from '../aiFeatures/integration/dailyReportFeature';

type Loader = () => Promise<AppointmentRepository>;
const canonicalObservedLoaders = new WeakSet<Loader>();

/** Injected stores may have writers outside the wrapped app routes. */
export function hasCanonicalAppointmentChangeEvents(load: Loader) {
  return canonicalObservedLoaders.has(load);
}

/** Wrap every app repository entry, including Calendar and manual edits. */
export function createAppointmentReminderRuntime(load: Loader) {
  const list = async () => (await load()).list();
  const coordinator = new AppointmentReminderCoordinator(
    list,
    appointmentReminderPort,
  );
  const observedLoad = async () => {
    const repository = await load();
    return inheritAppointmentRepositoryOwner(
      withAppointmentReminders(
        withAppointmentChangeEvents(repository),
        coordinator,
      ),
      repository,
    );
  };
  if (load === defaultReminderAppointmentLoader)
    canonicalObservedLoaders.add(observedLoad);
  return {
    coordinator,
    list,
    load: observedLoad,
    // A route key binds a delivered tap to its own visit, never the next visit.
    targets: new Map<string, AppointmentReminderTarget>(),
    // Home can show manual or already-started visits; these read-only targets never enter reminder scheduling or inference.
    overviewPreparationTargets: new Map<string, string>(),
    // The exact observed day is retained for this route, including provider detours.
    dailyReportTargets: new Map<string, DailyReminderEntry>(),
    dailyReportSelection: {
      selectReminder: null as
        | null
        | ((
            entryKey: string,
            request: DailyReportContextRequest,
          ) => Promise<DailyReminderEntry>),
    },
    dailyConversationTargets: new Map<
      string,
      {
        intent: DailyReportConversationIntent;
        operation?: ReturnType<
          ReturnType<typeof createDailyReportFeature>['start']
        >;
      }
    >(),
    dailyReportFollowUps: new Map<
      string,
      NonNullable<ConversationEntryContext['dailyReport']>
    >(),
  };
}

export type AppointmentReminderRuntime = ReturnType<
  typeof createAppointmentReminderRuntime
>;
const Context = createContext<AppointmentReminderRuntime | null>(null);
export const useAppointmentReminderRuntime = () => useContext(Context);

export function AppointmentReminderProvider({
  runtime,
  children,
}: {
  readonly runtime: AppointmentReminderRuntime;
  readonly children: ReactNode;
}) {
  useEffect(
    () =>
      subscribeChangedRecords(kind => {
        if (kind !== 'appointment') return;
        const { coordinator, load } = runtime;
        load().then(publishAppointmentChange, () => undefined);
        coordinator.reconcile().catch(() => undefined);
      }),
    [runtime],
  );
  return <Context.Provider value={runtime}>{children}</Context.Provider>;
}

/** Keep App's injected repository contract while sharing one coordinator. */
export function withAppointmentReminderApp<
  P extends { loadAppointments?: Loader },
>(Component: ComponentType<P>) {
  return function ReminderApp(props: P) {
    const load = props.loadAppointments ?? defaultReminderAppointmentLoader;
    const runtime = useMemo(
      () => createAppointmentReminderRuntime(load),
      [load],
    );
    return (
      <AppointmentReminderProvider runtime={runtime}>
        <Component {...props} loadAppointments={runtime.load} />
      </AppointmentReminderProvider>
    );
  };
}
