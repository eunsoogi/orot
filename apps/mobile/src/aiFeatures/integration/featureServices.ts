import {
  createFeatureSelectors,
  selectReportSession,
} from './selectReportSession';
import { createBoundToolSourceRoutes } from './verifiedBoundToolRead';
import { createArchivedCitationRouting } from './archivedCitationService';
import { inheritConversationReadOperation } from './conversationReadOperation';
import { createColdConversationServices } from './coldConversationServices';
import { operationRunId } from './featureRunIdentity';
import { publicMedicalQueryConsent } from '../../agent/execution/publicMedicalQueryConsent';
import { createPrivateEvidenceRag } from './privateEvidenceRag';
import { withProviderStage } from '../../providers/diagnostics';
import { createSelectedExternalEvidence } from './selectedExternalEvidence';
import type * as Agent from '@orot/agent-runtime';
import type { AiWorkflowObserver } from '../../agent/workflowActivity';
import { runRagConversationTurn as defaultRagRunner } from '../../ragConversation/service';
import { runDiseaseHypothesisAnalysis } from '../../diseaseHypotheses/task';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import type { AiFeatureLocalData } from './localData';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { executionOptions } from './featureServiceExecution';
import { createSymptomSummaryPersistence } from './symptomSummaryPersistence';
import { createRagConversationService } from './ragConversationService';
import { createConversationSummaryIntegration } from './conversationSummaryIntegration';
import { retainLiteratureResults } from './researchRetention';
import { createResearchInputTracker } from './researchInputTracker';
import type { AiFeatureServiceDependencies } from './featureServiceDependencies';
import { budgetAfterPublicSearch } from './defaultPublicSearch';
import { prepareAnalysisFeatureToolScope } from './analysisFeatureToolScope';
import { diseasePublicContextTaskForBudget } from './diseaseTaskWithPublicContext';
import {
  DISEASE_REQUEST,
  diseaseRunnerWithConversation,
} from './diseaseConversationEvidence';
import { createVisitQuestionFeatureServices } from './visitQuestionFeatureServices';
import { readCurrentDailyOverviewEligibility } from './dailyReportOverviewEligibility';
import { createDailyReportFeature } from './dailyReportFeature';
import { createDailyReportSourceRouting } from './dailyReportSources';
import { createHealthPatternFeatures } from './healthPatternFeatures';
import { createHealthPatternToolSource } from './healthPatternSharedTools';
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
  const diseaseRunner =
    dependencies.diseaseRunner ?? runDiseaseHypothesisAnalysis;
  const summaryPersistence = createSymptomSummaryPersistence({
    registry,
    data: privateLocalData,
    storage: dependencies.summaryStorage,
  });
  const { selectedAi, selectedAiForReport } = createFeatureSelectors(
    dependencies.selectedAi,
  );
  async function generateDiseaseHypotheses(
    signal?: AbortSignal,
    observer?: AiWorkflowObserver,
  ) {
    const selected = await withProviderStage('disease', 'selection', () =>
      selectedAiForReport(signal),
    );
    const data = await withProviderStage('disease', 'data', privateLocalData);
    const operationSignal = signal ?? new AbortController().signal;
    const researchInputs = createResearchInputTracker(registry, data);
    const external = createSelectedExternalEvidence({
      selected,
      consent,
      literature: retainLiteratureResults(
        literatureService,
        privateLocalData,
        'disease_hypotheses',
        undefined,
        researchInputs.recordResearch,
        { providerId: selected.provider.id, modelId: selected.modelId },
      ),
      literatureConsent: queryConsent,
      requireAbstract: true,
      recoverUnavailable: true,
      loadData: privateLocalData,
      originFeature: 'disease_hypotheses',
      captureResearchInputs: researchInputs.capture,
      validateResearchInputs: researchInputs.revalidate,
      onResearchRetained: researchInputs.recordResearch,
    });
    const runId = dependencies.createOperationRunId?.() ?? operationRunId();
    const evidence = await prepareAnalysisFeatureToolScope({
      selected,
      consent,
      external,
      data,
      registry,
      researchInputs,
      runId,
      signal: operationSignal,
    });
    const { publicSearch } = evidence;
    const execution = executionOptions({
      selected,
      operationRunId: runId,
      consent,
      registry,
      tools: evidence.tools,
      external: evidence.external,
      medicalExplanation: true,
      consentPurpose: 'disease_hypotheses',
    });
    const workflow = {
      ...execution,
      ...(evidence.refreshExternalToolOffers
        ? { refreshExternalToolOffers: evidence.refreshExternalToolOffers }
        : {}),
      execution: {
        ...execution.execution,
        budget: budgetAfterPublicSearch(
          execution.execution.budget,
          publicSearch,
          evidence.publicWebAttempted,
        ),
      },
      request: DISEASE_REQUEST,
      initialEvidence: evidence.initialEvidence,
    };
    const invocation = { ...observer, signal: operationSignal };
    const resolver = (reference: Agent.EvidenceReference) =>
      registry.resolve(reference);
    const task = diseasePublicContextTaskForBudget(workflow.execution.budget);
    const run = diseaseRunnerWithConversation(
      diseaseRunner,
      selected,
      operationSignal,
    );
    const outcome = await run(workflow, undefined, invocation, resolver, task);
    return summaryPersistence.save(
      evidence.annotate(outcome),
      selected,
      runId,
      operationSignal,
    );
  }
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
    selectedAi: () => selectedAi('conversation-text'),
    selectedAiForImages: selectedAi,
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
  const coldResume = createColdConversationServices(conversationDependencies);
  const visitQuestions = createVisitQuestionFeatureServices({
    loadLocalData,
    privateLocalData,
    registry,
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
    ...createConversationSummaryIntegration({
      consent,
      dependencies,
      loadData: privateLocalData,
      ordinaryMemory: !dependencies.loadLocalData,
      selectedAi,
      selectText: conversationDependencies.selectedAi,
      selectRetainedSession: selectReportSession(selectedAi),
      registry,
      sendRagMessage,
      dailyReport,
      dailyReportSources,
      coldResume,
      loadSavedVisitQuestions: visitQuestions.loadSavedVisitQuestions,
    }),
    ...visitQuestions,
    async conversationArtifacts() {
      const data = await privateLocalData();
      return data.conversationArtifactDiscovery
        ? data.conversationArtifactDiscovery(registry)
        : null;
    },
    summaryHistory: summaryPersistence.history,
    externalEvidence,
    generateDiseaseHypotheses,
    resolveSource: reference => registry.resolve(reference),
    ...createBoundToolSourceRoutes(registry),
    readSource,
  };
}
