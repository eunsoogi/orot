import { selectReportSession } from './selectReportSession';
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
import { requireSelectedAi, resolveSelectedAiProvider } from './provider';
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
import { publicSummaryTaskForProvider } from './publicSummaryTask';
import { createVisitQuestionFeatureServices } from './visitQuestionFeatureServices';
import { readCurrentDailyOverviewEligibility } from './dailyReportOverviewEligibility';
import { createDailyReportFeature } from './dailyReportFeature';
import { createDailyReportSourceRouting } from './dailyReportSources';
import { createHealthPatternFeatures } from './healthPatternFeatures';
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
  const options = dependencies.selectedAi;
  async function selectedAi(
    purpose?: Parameters<typeof resolveSelectedAiProvider>[2],
  ) {
    return requireSelectedAi(
      await resolveSelectedAiProvider(options, undefined, purpose),
    );
  }
  const selectedAiForReport = (
    signal?: AbortSignal,
    isCurrent?: () => boolean,
    kind: 'report' | 'report-membership' = 'report',
  ) => selectedAi({ kind, signal, isCurrent });
  async function analyze(
    summary: boolean,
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
        summary ? 'symptom_summary' : 'disease_hypotheses',
        undefined,
        researchInputs.recordResearch,
        { providerId: selected.provider.id, modelId: selected.modelId },
      ),
      literatureConsent: queryConsent,
      requireAbstract: true,
      recoverUnavailable: !summary,
      loadData: privateLocalData,
      originFeature: summary ? 'symptom_summary' : 'disease_hypotheses',
      captureResearchInputs: researchInputs.capture,
      validateResearchInputs: researchInputs.revalidate,
      onResearchRetained: researchInputs.recordResearch,
    });
    const runId = dependencies.createOperationRunId?.() ?? operationRunId();
    const evidence = await prepareAnalysisFeatureToolScope({
      summary,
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
      consentPurpose: summary ? 'symptom_summary' : 'disease_hypotheses',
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
      request: summary
        ? '복용약과 활동·걸음수, 혈압·심박수·체중, 수면 및 증상 기록에서 확인된 내용을 날짜와 함께 정리해 주세요. 관련 공개 웹자료나 의학 문헌의 일반적인 의미를 별도 항목으로 작성해 주세요. 웹검색에서 AI가 정리한 설명과 원문 문헌, 개인 기록의 사실을 구분하고 개인의 질환이나 원인으로 단정하지 마세요. 검색을 사용할 수 없다면 의학 설명은 만들지 말고 그 한계를 밝히세요.'
        : DISEASE_REQUEST,
      initialEvidence: evidence.initialEvidence,
    };
    const invocation = { ...observer, signal: operationSignal };
    const resolver = (reference: Agent.EvidenceReference) =>
      registry.resolve(reference);
    const task = summary
      ? publicSummaryTaskForProvider(selected.option, registry, {
          budget: workflow.execution.budget,
          providerWindowTokens:
            selected.provider.capabilities.contextWindowTokens,
          remoteProcessing: selected.remoteProcessing,
          authorizedPublicContext: publicSearch.status === 'success',
        })
      : diseasePublicContextTaskForBudget(workflow.execution.budget);
    const run = summary
      ? diseaseRunner
      : diseaseRunnerWithConversation(diseaseRunner, selected, operationSignal);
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
    selectedAiForReport: (signal: AbortSignal) =>
      selectedAi({ kind: 'report', signal, basePurpose: 'conversation-text' }),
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
    ...createHealthPatternFeatures(consent, selectedAiForReport),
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
      diseaseRunner,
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
    generateDiseaseHypotheses: (signal, observer) =>
      analyze(false, signal, observer),
    summarizeSymptoms: (signal, observer) => analyze(true, signal, observer),
    resolveSource: reference => registry.resolve(reference),
    ...createBoundToolSourceRoutes(registry),
    readSource,
  };
}
