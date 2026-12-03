import {
  createContext,
  useContext,
  useMemo,
  type Context,
  type ReactNode,
} from 'react';
import type { NavigationController } from '../navigation/navigationController';
import type { AppRootTab } from '../navigation/rootTabs';
import { RecordsHubSection } from './RecordsHubSection';
import { AppRouteContent } from './AppRouteContent';
import { OverviewImportFeedbackProvider } from './overview/OverviewImportFeedback';
import { MedicalDocumentImportRoute } from './MedicalDocumentImportRoute';
import type { AppRouteContentProps } from './AppProps';
import type { AppNavigationRoute } from './appNavigationRoute';
import { useAppOverviewData } from './useAppOverviewData';
import {
  createOverviewVisitSelection,
  OverviewVisitSelectionContext,
} from './overview/overviewVisitSelection';
import { loadRecordingSummaries } from '../recording/loadRecordingSummaries';
import { RecordsSourcePaging } from './RecordsSourcePagingContext';
import { useOverviewActivity } from './useOverviewActivity';
import { OverviewMetricSelectionRoute } from './overview/OverviewMetricSelectionRoute';

type OwnerData = ReturnType<typeof useAppOverviewData>;
type AppointmentData = Pick<
  OwnerData,
  | 'appointmentRepository'
  | 'appointmentState'
  | 'appointmentVerificationPending'
  | 'nextAppointment'
  | 'refreshAppointments'
>;
type RecordingData = Pick<
  OwnerData,
  'recordings' | 'recordingState' | 'refreshRecordings'
>;
const Appointments = createContext<AppointmentData | null>(null);
const Recordings = createContext<RecordingData | null>(null);
type Inputs = Parameters<typeof useAppOverviewData>;

/** A data refresh publishes only to route subscribers, not the navigation shell. */
export function AppOverviewDataBoundary({
  activeTab,
  controller,
  loadAppointments,
  loadRecordings,
  children,
}: {
  readonly activeTab: AppRootTab;
  readonly controller: NavigationController<AppNavigationRoute>;
  readonly loadAppointments: Inputs[0];
  readonly loadRecordings: Inputs[1];
  readonly children: ReactNode;
}) {
  const active = useOverviewActivity(controller, activeTab);
  const useIndexForRecords = loadRecordings === loadRecordingSummaries;
  const {
    appointmentRepository,
    appointmentState,
    appointmentVerificationPending,
    nextAppointment,
    recordings,
    recordingState,
    refreshAppointments,
    refreshRecordings,
  } = useAppOverviewData(
    loadAppointments,
    loadRecordings,
    active.overview,
    // The stock index owns audio; no root or child consumes the legacy list.
    !useIndexForRecords && active.recordings,
    !useIndexForRecords,
  );
  const appointmentData = useMemo(
    () => ({
      appointmentRepository,
      appointmentState,
      appointmentVerificationPending,
      nextAppointment,
      refreshAppointments,
    }),
    [
      appointmentRepository,
      appointmentState,
      appointmentVerificationPending,
      nextAppointment,
      refreshAppointments,
    ],
  );
  const recordingData = useMemo(
    () => ({
      recordings,
      recordingState,
      refreshRecordings,
    }),
    [recordings, recordingState, refreshRecordings],
  );
  const visitSelection = useMemo(createOverviewVisitSelection, []);
  return (
    <OverviewVisitSelectionContext.Provider
      value={active.overview ? visitSelection : null}
    >
      <Appointments.Provider value={appointmentData}>
        <Recordings.Provider value={recordingData}>
          <RecordsSourcePaging.Provider value={useIndexForRecords}>
            <OverviewImportFeedbackProvider>
              {children}
            </OverviewImportFeedbackProvider>
          </RecordsSourcePaging.Provider>
        </Recordings.Provider>
      </Appointments.Provider>
    </OverviewVisitSelectionContext.Provider>
  );
}

type RouteProps = Omit<AppRouteContentProps, keyof OwnerData>;
const idleAppointments: AppointmentData = {
  appointmentRepository: null,
  appointmentState: 'loading',
  appointmentVerificationPending: true,
  nextAppointment: null,
  refreshAppointments: async () => {},
};
const idleRecordings: RecordingData = {
  recordings: [],
  recordingState: 'loading',
  refreshRecordings: async () => {},
};

/** Subscribe only to the independently owned data actually rendered by each route. */
export function AppOverviewDataRouteContent(props: RouteProps) {
  const route = props.actions.route.name;
  if (route === 'overview-metric-selection')
    return <OverviewMetricSelectionRoute actions={props.actions} />;
  if (route === 'medical-document-import')
    return (
      <MedicalDocumentImportRoute
        service={props.documentImportService}
        actions={props.actions}
      />
    );
  const root = route === 'root' ? props.activeTab : undefined;
  if (root === 'overview') return <OverviewRouteContent {...props} />;
  if (root === 'records')
    return (
      <RecordsHubSection>
        <RecordingRouteContent {...props} />
      </RecordsHubSection>
    );
  if (route === 'appointments' || route === 'schedule')
    return <AppointmentRouteContent {...props} />;
  if (route === 'recent-records') return <RecordingRouteContent {...props} />;
  return (
    <AppRouteContent {...props} {...idleAppointments} {...idleRecordings} />
  );
}

function useOwnedData<T>(owner: Context<T | null>) {
  const data = useContext(owner);
  if (!data) throw new Error('The overview data owner is missing.');
  return data;
}

function OverviewRouteContent(props: RouteProps) {
  const appointments = useOwnedData(Appointments);
  const recordings = useOwnedData(Recordings);
  return <AppRouteContent {...props} {...appointments} {...recordings} />;
}

function AppointmentRouteContent(props: RouteProps) {
  const appointments = useOwnedData(Appointments);
  return <AppRouteContent {...props} {...appointments} {...idleRecordings} />;
}

function RecordingRouteContent(props: RouteProps) {
  const recordings = useOwnedData(Recordings);
  return <AppRouteContent {...props} {...idleAppointments} {...recordings} />;
}
