import {
  prepareHealthSummaryOpening,
  observeHealthSummaryWhileCurrent,
} from './healthSummaryOpeningPreflight';
import { conversationConsentScope } from './conversationBackgroundProvider';
import type { HealthSummaryDiagnostic } from './healthSummaryDiagnostic';
import { startContextualConversationOpening } from './contextualConversationOpening';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { runDiseaseHypothesisAnalysis } from '../../diseaseHypotheses/task';
import * as summary from './localOnlyHealthSummaryTask';
import type { SymptomSummaryStorage } from '../../diseaseHypotheses/savedSummaries';
import type {
  HealthSummaryRequest,
  HealthSummaryResult,
} from '../../ragConversation/healthSummary';
import { parseHealthSummaryWindow } from '../../ragConversation/healthSummary';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { requireSelectedAi } from './provider';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { bindSummaryWindow } from './summaryWindowTool';
import { createSymptomSummaryPersistence } from './symptomSummaryPersistence';
import { executionOptions } from './featureServiceExecution';
import {
  createMedicalDocumentSearchTool,
  documentOnlySummaryWindow,
  resolveSummaryHistoryWindow,
} from './medicalDocumentSearchTool';
import { stableJson } from './evidenceUtils';
import {
  failureFromWorkflow,
  type RagConversationOutcome,
} from '../../ragConversation/outcome';
/** One operation owns its retry closure and its original provider, period and result. */
export function createHealthSummaryService(input: {
  selectedAi: () => Promise<ReturnType<typeof requireSelectedAi>>;
  loadData: () => Promise<AiFeatureLocalData>;
  registry: LocalEvidenceReferenceRegistry;
  consent: MultiAgentWorkflowOptions['consent'];
  runner: typeof runDiseaseHypothesisAnalysis;
  storage?: () => Promise<SymptomSummaryStorage>;
  createRunId: () => string;
  now?: () => string;
  timeZone?: () => string;
}) {
  return async (
    request: HealthSummaryRequest,
    signal: AbortSignal,
    observer?: RagConversationObserver,
    diagnostic?: HealthSummaryDiagnostic,
  ): Promise<
    | {
        result: HealthSummaryResult;
        retry: () => Promise<HealthSummaryResult | null>;
        providerId: string;
        modelId: string;
      }
    | { failure: RagConversationOutcome }
  > => {
    const consent = conversationConsentScope(input.consent, observer);
    const createdAt = input.now?.() ?? new Date().toISOString();
    const timeZone =
      input.timeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const explicitWindow =
      request.window === undefined
        ? undefined
        : parseHealthSummaryWindow(request.window);
    if (
      (request.window !== undefined && !explicitWindow) ||
      !request.question.trim() ||
      request.question.length > 1000
    )
      throw new Error('Invalid health summary request.');
    const { selected, data, feature } = await prepareHealthSummaryOpening(
      input,
      signal,
      observer,
      diagnostic,
    );
    if (!data?.readHealthContext || signal.aborted)
      return {
        failure: {
          status: 'failure',
          kind: signal.aborted ? 'cancelled' : 'retrieval_failed',
        },
      };
    let retrievalFailed = false;
    const read = data.readHealthContext;
    const bound = bindSummaryWindow(
      createHealthContextTool(
        async (...args) => {
          try {
            return await read(...args);
          } catch (error) {
            if (!args[2]?.aborted) retrievalFailed = true;
            throw error;
          }
        },
        input.registry,
        'rag',
        false,
        data.resolveHealthContextWindow,
      ),
      {
        window: explicitWindow,
        endAt: createdAt,
        timeZone,
        resolveWindow: resolveSummaryHistoryWindow(data),
      },
    );
    // local-health-context cannot read imported documents; this companion tool
    // follows the same admitted period so checkup results can join the summary.
    const documents = createMedicalDocumentSearchTool({
      data,
      registry: input.registry,
      period: () => bound.chosenWindow() ?? explicitWindow,
    });
    const runId = input.createRunId();
    const baseExecution = executionOptions({
      selected,
      operationRunId: runId,
      consent,
      registry: input.registry,
      tools: summary.toolsForProvider(selected, bound.tool, documents.tool),
      consentPurpose: 'symptom_summary',
    });
    // This workflow cannot read or request consent for reviewed memory.
    const execution = {
      ...baseExecution,
      execution: {
        ...baseExecution.execution,
        allowedScope: { sourceKinds: ['personal_record'] as const },
        consentScope: {
          ...baseExecution.execution.consentScope,
          dataCategories: ['health_records', 'conversation'],
        },
      },
    };
    const opening = startContextualConversationOpening({
      diagnosticFeature: feature,
      selected,
      request: request.question,
      observer,
      signal,
      consent,
      consentScope: execution.execution.consentScope,
      allowedScope: execution.execution.allowedScope,
    });
    try {
      // The optional reviewed journal cannot hold a stopped Summary open.
      await observeHealthSummaryWhileCurrent(() => opening.done, signal);
    } finally {
      opening.dispose();
    }
    if (signal.aborted)
      return { failure: { status: 'failure', kind: 'cancelled' } };
    const { registry } = input;
    const task = summary.localOnlyHealthSummaryTask(
      selected.provider.id,
      registry,
      feature,
    );
    const outcome = await input.runner(
      {
        ...execution,
        request: request.question,
        initialEvidence: { items: [], coverage: [], conflicts: [] },
      },
      undefined,
      { ...observer, signal },
      ref => input.registry.resolve(ref),
      task,
      feature,
    );
    if (outcome.status !== 'workflow')
      return { failure: { status: 'failure', kind: 'retrieval_failed' } };
    if (outcome.result.status !== 'result') {
      const failure = failureFromWorkflow(outcome.result);
      return {
        failure:
          retrievalFailed &&
          (failure.status === 'no_evidence' ||
            failure.status === 'insufficient' ||
            (failure.status === 'failure' && failure.kind === 'unavailable'))
            ? { status: 'failure', kind: 'retrieval_failed' }
            : failure,
      };
    }
    const refs = outcome.result.checkpoint.evidenceReferences;
    const window =
      bound.admittedWindow() ??
      documentOnlySummaryWindow(documents, refs, bound.chosenWindow());
    if (
      !window ||
      !refs.length ||
      refs.some(ref => {
        if (documents.admits(ref, window)) return false;
        const locator = input.registry.resolve(ref)?.locator;
        if (
          !locator ||
          typeof locator !== 'object' ||
          !('kind' in locator) ||
          locator.kind !== 'health_context_period' ||
          !('window' in locator)
        )
          return true;
        return stableJson(locator.window) !== stableJson(window);
      })
    )
      // Reject before persistence and preserve the stage for the calling card.
      return { failure: { status: 'failure', kind: 'validation_failed' } };
    const reference = { summaryId: `${createdAt}-${runId}`, window };
    const persistence = createSymptomSummaryPersistence({
      registry: input.registry,
      data: input.loadData,
      storage: input.storage,
    });
    observer?.onSummarySaveStart?.();
    let saved: Awaited<ReturnType<typeof persistence.save>>;
    let committed = false;
    try {
      saved = await persistence.save(
        outcome,
        selected,
        runId,
        signal,
        createdAt,
      );
      committed =
        saved.status === 'workflow' &&
        saved.result.status === 'result' &&
        saved.result.value.savedSummary?.status === 'saved';
    } finally {
      // The callback describes this write only; a later conversation commit is separate.
      observer?.onSummarySaveSettled?.(committed);
    }
    if (saved.status !== 'workflow' || saved.result.status !== 'result')
      return { failure: { status: 'failure', kind: 'unavailable' } };
    return {
      result: { reference, analysis: saved.result.value },
      providerId: selected.provider.id,
      modelId: selected.modelId,
      retry: async () => {
        const analysis = await persistence.history.retrySave?.();
        return analysis ? { reference, analysis } : null;
      },
    };
  };
}
