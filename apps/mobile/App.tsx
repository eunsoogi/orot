import { allowsAppNavigationRoute } from './src/routes/appNavigationRoute';
import { useAppAuxiliaryRuntime } from './src/appEntry/useAppAuxiliaryRuntime';
import { AppCanonicalConversationScene } from './src/routes/AppCanonicalConversationScene';
import {
  defaultReminderAppointmentLoader,
  withAppointmentReminderApp,
} from './src/appointmentReminders/AppointmentReminderContext';
import { GatedReminderDeliveryHost } from './src/assistantAppearance/GatedReminderDeliveryHost';
import { RecordSourceNavigationProvider } from './src/routes/RecordSourceNavigation';
import {
  createDailyShellRegistration,
  DailyShellRegistration,
} from './src/routes/overview/dailyShellRegistration';
import { useAppRootTab } from './src/routes/useAppRootTab';
import {
  AppRetainedConversationTab,
  conversationTabAuthority,
  nonRootRouteOwnsScroll,
  rootTabPresentationGuards,
} from './src/routes/AppRetainedConversationTab';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { RecentMaterialReadinessHost } from './src/routes/RecentMaterialReadinessContext';
import { eventKitCalendarBridge } from './src/calendar/calendarBridge';
import { loadRecordingSummaries } from './src/recording/loadRecordingSummaries';
import { AiFeatureSharedNavigationStateProvider } from './src/aiFeatures/integration/AiFeatureSharedNavigationState';
import { useAppAiServices } from './src/routes/AppConversationScene';
import { renderVisitQuestionsRoute } from './src/routes/OverviewVisitQuestionsRoute';
import MedicalAppointmentRoute from './src/medicalAppointments/MedicalAppointmentRoute';
import {
  createNavigationController,
  NavigationRouteAdapter,
} from './src/navigation';
import { appContentLayoutOwner } from './src/navigation/appContentLayoutPolicy';
import { createNavigationRootTabs } from './src/navigation/rootTabs';
import type { AppNavigationRoute } from './src/routes/AppRouteContent';
import * as overview from './src/routes/AppOverviewDataBoundary';
import type { AppProps } from './src/routes/AppEntryProps';
import { appColors } from './src/layout/appColors';
import { listLocalHealthObservationPage } from './src/healthkit/healthObservationLibrary';
import { healthObservationFixturePages } from './src/healthkit/healthObservationFixturePages';
import type { HealthRecordsDetailSelection } from './src/healthkit/healthRecordsLibraryModel';
import { resolveHealthRecordsMedicationLoader } from './src/healthkit/healthRecordsMedicationLibrary';
import { withAssistantAppearance } from './src/assistantAppearance/AssistantAppearanceProvider';
import { withFirstRunRestore } from './src/appEntry/FirstRunRestoreGate';

function App({
  loadAppointments = defaultReminderAppointmentLoader,
  loadRecordings = loadRecordingSummaries,
  calendarBridge = eventKitCalendarBridge,
  loadBloodPressureObservations,
  loadHealthObservations,
  loadHealthObservationPage,
  loadHealthRecordMedications,
  aiFeatureServiceDependencies,
  renderVisitQuestions,
  documentImportService,
  dailyNativeDetailFixture,
}: AppProps) {
  const readHealthPage = useMemo(() => {
    if (loadHealthObservationPage) return loadHealthObservationPage;
    // Legacy injected fixtures remain supported; production always uses bounded SQL pages.
    const fixture = loadHealthObservations ?? loadBloodPressureObservations;
    return fixture
      ? healthObservationFixturePages(fixture)
      : listLocalHealthObservationPage;
  }, [
    loadHealthObservationPage,
    loadHealthObservations,
    loadBloodPressureObservations,
  ]);
  const readHealthRecordMedications = resolveHealthRecordsMedicationLoader(
    loadHealthRecordMedications,
    Boolean(
      loadHealthObservationPage ||
      loadHealthObservations ||
      loadBloodPressureObservations,
    ),
  );
  const ai = useAppAiServices(aiFeatureServiceDependencies);
  const { calendarSync } = useAppAuxiliaryRuntime(ai.consent, calendarBridge);
  const conversationSessionOptions = useMemo(
    () => ai.services.conversationSessionOptions(),
    [ai.services],
  );
  const root = useAppRootTab();
  const { activeTab, activeTabRef, selectActiveTab, capturePromptTab } = root;
  const [selectedProvider, setSelectedProvider] = useState('');
  const [healthRecordDetailSelection, setHealthRecordDetailSelection] =
    useState<HealthRecordsDetailSelection | null>(null);
  const [appNavigation] = useState(() =>
    createNavigationController<AppNavigationRoute>(
      'root',
      allowsAppNavigationRoute,
    ),
  );
  const dailyShell = useMemo(
    () =>
      dailyNativeDetailFixture
        ? createDailyShellRegistration(appNavigation)
        : undefined,
    [appNavigation, dailyNativeDetailFixture],
  );
  function openRecording() {
    selectActiveTab('records');
    appNavigation.push('recording');
  }
  const rootTabs = createNavigationRootTabs(activeTab, selectActiveTab);
  const shell = (
    <View style={styles.appShell}>
      <DailyShellRegistration.Provider value={dailyShell}>
        <RecordSourceNavigationProvider>
          <AiFeatureSharedNavigationStateProvider
            conversationSessionOptions={conversationSessionOptions}
            subscribeRootConversationVisibility={
              root.subscribeRootConversationVisibility
            }
          >
            <NavigationRouteAdapter
              controller={appNavigation}
              // Recent records and root pages each retain one route-owned scroll host.
              scrollable={nonRootRouteOwnsScroll}
              rootTabs={route => (route.name === 'root' ? rootTabs : undefined)}
              contentLayoutOwner={appContentLayoutOwner}
            >
              {/* Settings and AI use the same account services and persisted selection. */}
              {actions => (
                <AppRetainedConversationTab
                  actions={actions}
                  activeTab={activeTab}
                  conversationOnOverview
                  captureDietTab={root.captureDietTab}
                  {...rootTabPresentationGuards(
                    appNavigation,
                    actions.route,
                    activeTabRef,
                    !documentImportService &&
                      loadRecordings === loadRecordingSummaries,
                  )}
                  renderConversation={(sceneActions, overviewBody) => (
                    <AppCanonicalConversationScene
                      dashboard={overviewBody}
                      actions={sceneActions}
                      defaultConversation={sceneActions.route.name === 'root'}
                      {...conversationTabAuthority(
                        appNavigation,
                        sceneActions.route,
                        () => activeTabRef.current === 'overview',
                      )}
                      consent={ai.consent}
                      services={ai.services}
                      renderVisitQuestions={
                        renderVisitQuestions ?? renderVisitQuestionsRoute
                      }
                      serviceDependencies={aiFeatureServiceDependencies}
                      onProviderSelectionCommitted={(_, provider) =>
                        setSelectedProvider(provider.displayName)
                      }
                    />
                  )}
                >
                  {actions.route.name === 'medical' ||
                  actions.route.name === 'medical-manual' ? (
                    <MedicalAppointmentRoute
                      bridge={calendarBridge}
                      calendarSync={calendarSync}
                      manual={actions.route.name === 'medical-manual'}
                      onOpenCalendarSettings={() =>
                        appNavigation.push('settings-sync-status')
                      }
                      onOpenProviderSelection={() =>
                        actions.push('settings-provider')
                      }
                      loadAppointments={loadAppointments}
                      selectedAiResolverOptions={
                        aiFeatureServiceDependencies?.selectedAi
                      }
                    />
                  ) : (
                    <overview.AppOverviewDataRouteContent
                      documentImportService={documentImportService}
                      loadSavedVisitQuestions={
                        ai.services.loadSavedVisitQuestions
                      }
                      discoverManualVisits={ai.services.conversationArtifacts}
                      actions={actions}
                      activeTab={activeTab}
                      onOpenDiet={() => selectActiveTab('diet')}
                      ownsHomeEntry={root.captureHomeEntry(appNavigation)}
                      recordsTabAuthority={root.recordsTabAuthority}
                      calendarBridge={calendarBridge}
                      calendarSync={calendarSync}
                      selectedProvider={selectedProvider}
                      serviceDependencies={aiFeatureServiceDependencies}
                      onProviderSelectionCommitted={(_, provider) =>
                        setSelectedProvider(provider.displayName)
                      }
                      openProviderSettings={() =>
                        appNavigation.push('settings-provider')
                      }
                      openVisitQuestions={() =>
                        appNavigation.push('visit-questions')
                      }
                      openDiseaseHypotheses={() =>
                        appNavigation.push('disease-hypotheses')
                      }
                      openExternalEvidence={() =>
                        appNavigation.push('external-evidence')
                      }
                      openRecording={openRecording}
                      loadHealthObservations={readHealthPage}
                      loadHealthRecordMedications={readHealthRecordMedications}
                      healthRecordDetailSelection={healthRecordDetailSelection}
                      onHealthRecordDetailSelectionChange={
                        setHealthRecordDetailSelection
                      }
                    />
                  )}
                </AppRetainedConversationTab>
              )}
            </NavigationRouteAdapter>
            <GatedReminderDeliveryHost
              controller={appNavigation}
              retention={conversationSessionOptions.retention}
              loadLocalData={aiFeatureServiceDependencies?.loadLocalData}
              selectTab={selectActiveTab}
              capturePromptTab={capturePromptTab}
            />
            {ai.disclosureSheet}
          </AiFeatureSharedNavigationStateProvider>
        </RecordSourceNavigationProvider>
      </DailyShellRegistration.Provider>
    </View>
  );
  return (
    <overview.AppOverviewDataBoundary
      controller={appNavigation}
      {...{ activeTab, loadAppointments, loadRecordings }}
    >
      <RecentMaterialReadinessHost>{shell}</RecentMaterialReadinessHost>
    </overview.AppOverviewDataBoundary>
  );
}
const styles = StyleSheet.create({
  appShell: { flex: 1, backgroundColor: appColors.background },
});
export default withFirstRunRestore(
  withAssistantAppearance(withAppointmentReminderApp(App)),
);
