import { AppointmentManagementRoute } from './AppointmentManagementRoute';
import { DietHomeRoute } from '../diet/DietHomeRoute';
import { DietMenuAnalysisRoute } from '../diet/DietMenuAnalysisRoute';
import { MealDetailRoute } from '../diet/MealDetailRoute';
import { MealReviewRoute } from '../diet/MealReviewRoute';
import { RecordsMaterialDestination } from './RecordsMaterialDestination';
import { SavedMemoryDetail } from '../memory/SavedMemoryDetail';
import { OpenMemorySourceContext } from '../memory/MemorySourceButton';
import { symptomDetail, useRecordNav } from './RecordSourceNavigation';
import { LegacySymptomData } from './LegacySymptomData';
import { MedicalDocumentDestination } from './MedicalDocumentDestination';
import { useIsFocused } from '@react-navigation/native';
import { RecordingReviewRoute } from './RecordingReviewRoute';
import RecordingScreen from '../recording/RecordingScreen';
import { transcriptEvidenceService } from '../transcription/transcriptEvidenceService';
import { AppOverviewRoute } from './AppOverviewRoute';
import { SavedRecordingsRoute } from './SavedRecordingsRoute';
import { RecordsRoute } from './RecordsRoute';
import { ScheduleOwnedRoute } from './ScheduleOwnedRoute';
import { isRegistryApiKeyAccountRoute } from '../providers/apiKey/apiKeyAccountNavigation';
import { SettingsRoute } from './SettingsRoute';
import { SettingsDetailsRoute } from './SettingsDetailsRoute';
import { HealthRecordsDestination } from './HealthRecordsRoute';
import { useRootTabPresentation } from './RetainedRootTabPresentation';
import type { AppRouteContentProps } from './AppProps';
export type { AppNavigationRoute } from './appNavigationRoute';
export function AppRouteContent(routeProps: AppRouteContentProps) {
  const {
    documentImportService,
    actions: routeActions,
    activeTab,
    recordsTabAuthority,
    appointmentRepository,
    appointmentState,
    recordings,
    recordingState,
    refreshAppointments,
    refreshRecordings,
    calendarBridge,
    calendarSync,
    selectedProvider,
    serviceDependencies,
    onProviderSelectionCommitted,
    openProviderSettings,
    openRecording,
    ...healthRecords
  } = routeProps;
  const { actions, visible, guard } = useRootTabPresentation(routeActions);
  const active = useIsFocused() && visible;
  const recordNav = useRecordNav(actions, active, recordsTabAuthority);
  const { sourceId, openMemory, openDocument } = recordNav;
  if (actions.route.name === 'root') {
    switch (activeTab) {
      case 'overview':
        return (
          <AppOverviewRoute {...routeProps} actions={actions} active={active} />
        );
      case 'diet':
        return <DietHomeRoute actions={actions} active={active} />;
      case 'records':
        return (
          <RecordsRoute
            {...recordNav}
            onOpenGeneratedReports={() => actions.push('generated-reports')}
            onOpenSavedResearch={() => actions.push('saved-research')}
            onOpenImportedMedicalDocuments={() =>
              actions.push('medical-documents')
            }
            memoryActive={active}
            onOpenSchedule={() => actions.push('schedule')}
            documentImportService={documentImportService}
            recordings={recordings}
            recordingState={recordingState}
            onRetryRecordings={guard(refreshRecordings)}
            onOpenSavedRecordings={() => actions.push('saved-recordings')}
            onOpenRecording={guard(openRecording)}
            onOpenHealthLibrary={() => actions.push('health-records')}
            onOpenManualHistory={() => actions.push('manual-history')}
          />
        );
      case 'conversation':
        return null;
      case 'settings':
        return (
          <SettingsRoute
            selectedProvider={selectedProvider}
            selectedAiResolverOptions={serviceDependencies?.selectedAi}
            onOpenProviderSettings={openProviderSettings}
            onOpenAccounts={() => actions.push('settings-accounts')}
            onOpenDisplayMode={() => actions.push('settings-display-mode')}
            onOpenNotifications={() => actions.push('settings-notifications')}
            onOpenMemory={() => actions.push('settings-memory')}
            onOpenDiet={() => actions.push('settings-diet')}
            onOpenPrivacy={() => actions.push('settings-privacy')}
            onOpenPrivacyPolicy={() => actions.push('settings-privacy-policy')}
            onOpenAiTools={() => actions.push('settings-ai-tools')}
            onOpenDataSources={() => actions.push('settings-data-sources')}
            onOpenDeleteData={() => actions.push('settings-delete-data')}
          />
        );
    }
  }
  const renderSettings = () => (
    <SettingsDetailsRoute
      active={active}
      actions={actions}
      calendarSync={calendarSync}
      onSelectionCommitted={onProviderSelectionCommitted}
      route={actions.route.name}
      serviceDependencies={serviceDependencies}
    />
  );
  switch (actions.route.name) {
    case 'schedule':
      return (
        <ScheduleOwnedRoute
          routeOwner={actions.ownership}
          appointmentRepository={appointmentRepository}
          appointmentState={appointmentState}
          bridge={calendarBridge}
          calendarSync={calendarSync}
          onRetry={() => refreshAppointments()}
          onOpenAppointments={() => actions.push('appointments')}
          onOpenMedicalAppointments={() => actions.push('medical')}
        />
      );
    case 'saved-memory-detail':
      return sourceId?.startsWith(symptomDetail) ? (
        <LegacySymptomData only={sourceId.slice(symptomDetail.length)} />
      ) : (
        <OpenMemorySourceContext.Provider
          value={recordNav.openConversationMessage}
        >
          <SavedMemoryDetail
            memoryId={sourceId}
            selectedOwner={recordNav.sourceOwner}
            active={active}
            ownership={actions.ownership}
          />
        </OpenMemorySourceContext.Provider>
      );
    case 'medical-documents':
    case 'medical-document-detail':
      return (
        <MedicalDocumentDestination
          catalog={actions.route.name === 'medical-documents'}
          {...{ active, openDocument, sourceId }}
          sourceOwner={recordNav.sourceOwner}
          ownership={actions.ownership}
          service={documentImportService}
          onBack={actions.onBack}
        />
      );
    case 'saved-recordings':
      return <SavedRecordingsRoute actions={actions} />;
    case 'diet-meal':
      return <MealDetailRoute actions={actions} />;
    case 'diet-review':
      return <MealReviewRoute actions={actions} />;
    case 'diet-menu-analysis':
      return <DietMenuAnalysisRoute actions={actions} />;
    case 'recording-review':
      return (
        <RecordingReviewRoute
          onBack={actions.onBack}
          routeKey={actions.route.key}
          routeOwner={actions.ownership}
        />
      );
    case 'recording':
      // Automatic and manual transcription share the same job registry inside the recording flow.
      return (
        <RecordingScreen
          onOpenSavedRecordings={() => actions.push('saved-recordings')}
          onBack={actions.onBack}
          transcriptService={transcriptEvidenceService}
        />
      );
    case 'health-records':
    case 'health-records-detail':
      return <HealthRecordsDestination {...healthRecords} actions={actions} />;
    case 'manual-history':
    case 'generated-reports':
    case 'generated-report-detail':
    case 'generated-report-source':
    case 'saved-research': {
      const props = { actions, onOpenMemory: openMemory, ...recordNav };
      return <RecordsMaterialDestination {...props} />;
    }
    case 'appointments':
      return (
        <AppointmentManagementRoute
          {...{
            actions,
            active,
            appointmentRepository,
            appointmentState,
            refreshAppointments,
          }}
        />
      );
    case 'settings-accounts':
    case 'settings-account-chatgpt':
    case 'settings-account-openai-api':
    case 'settings-provider':
    case 'settings-diet':
    case 'settings-privacy':
    case 'settings-privacy-policy':
    case 'settings-data-sources':
    case 'settings-ai-tools':
    case 'settings-delete-data':
    case 'settings-display-mode':
    case 'settings-notifications':
    case 'settings-memory':
    case 'settings-health-data':
    case 'settings-sync-status':
    case 'settings-backup':
      return renderSettings();
    default:
      return isRegistryApiKeyAccountRoute(actions.route.name)
        ? renderSettings()
        : null;
  }
}
