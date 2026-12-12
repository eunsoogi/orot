import { PersonalToolSourceRoute } from '../../ragConversation/personalToolSourceRoute';
import { useOpenPendingPersonalSource } from './usePendingPersonalSource';
import {
  PersonalSourceDetail,
  sourceOriginPresentation,
} from './PersonalSourceDetail';
import { useDailyReminderPrompt } from '../../appointmentReminders/useDailyReminderPrompt';
import { conversationChoiceActions } from '../../ragConversation/selectConversationChoice';
import { useCallback, useContext } from 'react';
import { View } from 'react-native';
import { ProviderSelectionFlow } from '../../providers/selection';
import {
  resolveSelectedAiProvider as resolveSelectedAi,
  type ResolveConversationModelDisplay,
} from './provider';
import { useDailyShellRoute } from '../../routes/overview/dailyShellRegistration';
import { AiFeatureFlowScreen } from './AiFeatureFlowScreen';
import { styles } from './AiFeatureFlow.styles';
import { useAiFeatureFlowNavigation } from './useAiFeatureFlowNavigation';
import { useAiFeatureSharedNavigationState } from './AiFeatureSharedNavigationState';
import { NavigationPrimaryActionContext } from '../../navigation/useNavigationPrimaryAction';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import {
  useConversationSessions,
  useRootConversationVisibilitySubscription,
} from '../../ragConversation/ConversationSessionsContext';
import { useConversationVisibility } from './useConversationVisibility';
import type { AiFeatureFlowProps } from './AiFeatureFlowProps';
export type { AiFeatureFlowProps };
export function AiFeatureFlow({
  consent,
  navigation,
  renderVisitQuestions,
  onOpenArticle,
  onProviderSelectionCommitted,
  serviceDependencies,
  services,
  isEntryCurrent,
  isRouteCurrent,
  isOwnHistorySourceCover,
  canonicalConversationRoot,
  onOpenConversationModelSettings,
}: AiFeatureFlowProps) {
  const conversationStore = useConversationSessions();
  const daily = useDailyShellRoute(navigation.route);
  const primaryActionHost = useContext(NavigationPrimaryActionContext);
  const reminderRuntime = useAppointmentReminderRuntime();
  const { state: shared, setState: setShared } =
    useAiFeatureSharedNavigationState();
  const {
    articleOpenError,
    handleOpenArticle,
    historySource,
    openProviderSelection,
    openSource,
    providerSelectionOpen,
    pushFeatureRoute,
    reportFeatureNavigationState,
    reportProviderNavigationState,
    reportVisitQuestionsRouteState,
    screenRoute,
    screenRouteKey,
    selectedAiRevision,
    setSelectedAiRevision,
    sourceDetailOpen,
    sourceReference,
  } = useAiFeatureFlowNavigation(
    navigation,
    onOpenArticle,
    isOwnHistorySourceCover,
    daily.pushHistorySource,
  );
  const openPersonalSource = useOpenPendingPersonalSource(
    navigation,
    isEntryCurrent ?? isRouteCurrent,
  );
  const pendingSheet =
    shared.pendingPersonalSource?.routeKey === navigation.route.key;
  const covered = sourceDetailOpen || providerSelectionOpen;
  const originInert = pendingSheet || historySource.historyBehindOwnSource;
  const rootVisibility = useRootConversationVisibilitySubscription();
  const isConversationVisible = useConversationVisibility(
    isEntryCurrent ?? isRouteCurrent,
    sourceDetailOpen || pendingSheet,
    providerSelectionOpen,
    Boolean(isRouteCurrent),
    {
      route: navigation.ownership,
      subscribeRoot: canonicalConversationRoot ? rootVisibility : undefined,
    },
  );
  const ownsConversationPresentation = useConversationVisibility(
    isRouteCurrent ?? isEntryCurrent,
    sourceDetailOpen,
    providerSelectionOpen,
  );
  const requestDailyReport = useDailyReminderPrompt({
    canonical: canonicalConversationRoot,
    rootKey: navigation.route.key,
    store: conversationStore,
    isVisible: isConversationVisible,
    services,
  });
  const resolveSelectedAiForRoute =
    useCallback<ResolveConversationModelDisplay>(
      display => resolveSelectedAi(serviceDependencies?.selectedAi, display),
      [serviceDependencies?.selectedAi],
    );
  const openHistory = () => pushFeatureRoute('conversation-history');
  const requestBack = useCallback(() => {
    navigation.onBack().catch(() => undefined);
  }, [navigation]);
  return (
    <View style={styles.container} testID="ai-feature-flow">
      <View style={styles.screen}>
        <View {...sourceOriginPresentation(covered, originInert)}>
          <NavigationPrimaryActionContext.Provider
            value={covered || originInert ? null : primaryActionHost}
          >
            <PersonalToolSourceRoute.Provider value={openPersonalSource}>
              <AiFeatureFlowScreen
                isEntryCurrent={isConversationVisible}
                ownsConversationPresentation={ownsConversationPresentation}
                {...historySource}
                route={screenRoute}
                dailyDetail={daily.dailyDetail}
                pushDailySource={openSource}
                reportOwnsOperation={!covered && !originInert}
                onOpenSavedAnalysis={() => pushFeatureRoute('saved-analysis')}
                onOpenSavedVisitQuestions={
                  renderVisitQuestions
                    ? () => pushFeatureRoute('saved-visit-questions')
                    : undefined
                }
                articleOpenError={articleOpenError}
                navigationRouteKey={screenRouteKey ?? undefined}
                analysisRouteOwner={
                  screenRouteKey === navigation.route.key
                    ? navigation.ownership
                    : undefined
                }
                onFeatureNavigationStateChange={reportFeatureNavigationState}
                renderVisitQuestions={renderVisitQuestions}
                onRouteStateChange={reportVisitQuestionsRouteState}
                onBack={requestBack}
                {...conversationChoiceActions(
                  conversationStore,
                  isConversationVisible,
                )}
                onOpenDailyReportChat={target => {
                  if (
                    (!isRouteCurrent && !isEntryCurrent) ||
                    !isConversationVisible() ||
                    !reminderRuntime
                  )
                    return;
                  const route = pushFeatureRoute('conversation-follow-up');
                  if (route)
                    reminderRuntime.dailyReportFollowUps.set(route.key, target);
                }}
                onOpenDailyReport={requestDailyReport}
                onOpenConversationHistory={
                  daily.dailyDetail?.openHistory ?? openHistory
                }
                onOpenSummaryHistory={() => {
                  setShared(current => ({
                    ...current,
                    summaryReturnRouteKey: screenRouteKey,
                  }));
                  pushFeatureRoute('summary-history');
                }}
                restoredSummary={
                  shared.summarySelection?.routeKey === screenRouteKey
                    ? shared.summarySelection.value
                    : undefined
                }
                onRestoreSummary={value => {
                  // Target the retained originating scene; selecting history never invokes generation.
                  const routeKey = shared.summaryReturnRouteKey;
                  if (!routeKey) return;
                  setShared(current => ({
                    ...current,
                    summarySelection: {
                      routeKey,
                      value,
                    },
                  }));
                  requestBack();
                }}
                onOpenExternalEvidence={() =>
                  pushFeatureRoute('external-evidence')
                }
                onOpenProviderSelection={
                  screenRoute === 'conversation-follow-up' &&
                  onOpenConversationModelSettings
                    ? onOpenConversationModelSettings
                    : openProviderSelection
                }
                onOpenSource={openSource}
                resolveSelectedAi={resolveSelectedAiForRoute}
                consent={consent}
                confirmConsent={async request =>
                  (await consent.authorize(request)) === 'authorized'
                }
                selectedAiRevision={selectedAiRevision}
                services={services}
                onOpenArticle={publication => {
                  handleOpenArticle(publication).then(
                    () => undefined,
                    () => undefined,
                  );
                }}
              />
            </PersonalToolSourceRoute.Provider>
          </NavigationPrimaryActionContext.Provider>
        </View>
        <PersonalSourceDetail
          navigation={navigation}
          onBack={requestBack}
          onNavigationStateChange={reportFeatureNavigationState}
          services={services}
          shared={shared}
          sourceDetailOpen={sourceDetailOpen}
          sourceReference={sourceReference}
        />
        {providerSelectionOpen ? (
          <View
            style={styles.sourceOverlay}
            testID="ai-feature-provider-overlay"
          >
            <ProviderSelectionFlow
              key={navigation.route.key}
              navigationRouteKey={navigation.route.key}
              selectionStore={serviceDependencies?.selectedAi?.selectionStore}
              chatGPTServices={serviceDependencies?.selectedAi?.chatGPTServices}
              safeAreaHandledByParent
              onBack={requestBack}
              onNavigationStateChange={reportProviderNavigationState}
              onSelectionCommitted={(selection, provider) => {
                setSelectedAiRevision(revision => revision + 1);
                onProviderSelectionCommitted?.(selection, provider);
                requestBack();
              }}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
