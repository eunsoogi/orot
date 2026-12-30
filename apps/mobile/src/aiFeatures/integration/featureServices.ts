import {
  createFeatureSelectors,
  selectReportSession,
} from './selectReportSession';
import { createBoundToolSourceRoutes } from './verifiedBoundToolRead';
import { createArchivedCitationRouting } from './archivedCitationService';
import { inheritConversationReadOperation } from './conversationReadOperation';
import { appOrdinaryConversationMemory } from './appOrdinaryConversationMemory';
import { createColdConversationServices } from './coldConversationServices';
import { publicMedicalQueryConsent } from '../../agent/execution/publicMedicalQueryConsent';
import { createPrivateEvidenceRag } from './privateEvidenceRag';
import type * as Agent from '@orot/agent-runtime';
import { runRagConversationTurn as defaultRagRunner } from '../../ragConversation/service';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import type { AiFeatureLocalData } from './localData';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { createSymptomSummaryPersistence } from './symptomSummaryPersistence';
import { createRagConversationService } from './ragConversationService';
import { createConversationSummaryIntegration } from './conversationSummaryIntegration';
import { retainLiteratureResults } from './researchRetention';
import type { AiFeatureServiceDependencies } from './featureServiceDependencies';
import { createVisitQuestionFeatureServices } from './visitQuestionFeatureServices';
import { readCurrentDailyOverviewEligibility } from './dailyReportOverviewEligibility';
import { createDailyReportFeature } from './dailyReportFeature';
import { createDailyReportSourceRouting } from './dailyReportSources';
import { createHealthPatternFeatures } from './healthPatternFeatures';
import { createHealthPatternToolSource } from './healthPatternSharedTools';
import { nameOverseasRowRefusal } from './nameOverseasRowRefusal';
import type { AiFeatureServices } from './featureServiceTypes';
export type { AiFeatureServiceDependencies, AiFeatureServices };
/** Connects selected AI, durable conversation sessions and revalidated local citations to feature screens. */
export function createAiFeatureServices(
  consent: Agent.MultiAgentWorkflowOptions['consent'],
  dependencies: AiFeatureServiceDependencies = {},
): AiFeatureServices {
  const registry = new LocalEvidenceReferenceRegistry();
  const queryConsent =
    dependencies.externalQueryConsent ?? publicMedicalQueryConsent(consent);
  const loadLocalData =
    dependencies.loadLocalData ??
    (async () => (await import('./localData')).openAiFeatureLocalData());
  const localDataCache = new WeakMap<AiFeatureLocalData, AiFeatureLocalData>();
  async function privateLocalData() {
    const data = await loadLocalData();
    let wrapped = localDataCache.get(data);
    if (!wrapped) {
      wrapped = { ...data, rag: createPrivateEvidenceRag(data.rag, registry) };
      inheritConversationReadOperation(data, wrapped);
      localDataCache.set(data, wrapped);
    }
    return wrapped;
  }
  const literatureService =
    dependencies.externalEvidence ?? createEuropePmcMedicalEvidenceService();
  const externalEvidence = retainLiteratureResults(
    literatureService,
    privateLocalData,
  );
  const summaryPersistence = createSymptomSummaryPersistence({
    registry,
    data: privateLocalData,
    storage: dependencies.summaryStorage,
  });
  const { selectedAi, selectedAiForReport, selectConversationDispatch } =
    createFeatureSelectors(dependencies.selectedAi);
  const dailyReport = createDailyReportFeature(consent, dependencies);
  const { dailyReportSources, readSource } = createDailyReportSourceRouting({
    data: privateLocalData,
    registry,
    report: dailyReport,
  });
  const conversationDependencies = {
    consent,
    queryConsent,
    externalEvidence: literatureService,
    loadLocalData: privateLocalData,
    selectedAi: selectConversationDispatch,
    selectedAiForImages: () => selectedAi(),
    selectedAiForReport: (signal: AbortSignal, allowPendingContext?: boolean) =>
      selectedAi(
        { kind: 'report', signal, basePurpose: 'conversation-text' },
        allowPendingContext,
      ),
    registry,
    ragRunner: dependencies.ragRunner ?? defaultRagRunner,
    createOperationRunId: dependencies.createOperationRunId,
    resolveDailyReport: dailyReportSources,
    overviewDailyReport: dailyReport,
  };
  const sendRagMessage = createRagConversationService(conversationDependencies);
  const coldResume = createColdConversationServices(
    conversationDependencies,
    undefined,
    dependencies.loadLocalData ? undefined : appOrdinaryConversationMemory,
  );
  const visitQuestions = createVisitQuestionFeatureServices({
    loadLocalData,
    privateLocalData,
    registry,
  });
  const refusal = nameOverseasRowRefusal(consent);
  const conversation = createConversationSummaryIntegration({
    consent,
    dependencies,
    loadData: privateLocalData,
    ordinaryMemory: !dependencies.loadLocalData,
    selectedAi,
    selectText: () => selectConversationDispatch(),
    selectRetainedSession: selectReportSession(selectedAi),
    registry,
    sendRagMessage,
    dailyReport,
    dailyReportSources,
    coldResume: {
      ...coldResume,
      resume: refusal.resume(coldResume.resume),
    },
    loadSavedVisitQuestions: visitQuestions.loadSavedVisitQuestions,
  });
  return {
    overviewDailyEligibility: readCurrentDailyOverviewEligibility,
    dailyReport,
    dailyReportSources,
    ...createHealthPatternFeatures(
      consent,
      selectedAiForReport,
      createHealthPatternToolSource(privateLocalData),
    ),
    ...createArchivedCitationRouting(privateLocalData, coldResume),
    ...conversation,
    sendRagMessage: refusal.send(conversation.sendRagMessage),
    ...visitQuestions,
    async conversationArtifacts() {
      const data = await privateLocalData();
      return data.conversationArtifactDiscovery
        ? data.conversationArtifactDiscovery(registry)
        : null;
    },
    summaryHistory: summaryPersistence.history,
    externalEvidence,
    resolveSource: reference => registry.resolve(reference),
    ...createBoundToolSourceRoutes(registry),
    readSource,
  };
}
