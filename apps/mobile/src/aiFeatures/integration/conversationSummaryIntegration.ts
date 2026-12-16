import { rememberHealthSummarySection } from './rememberHealthSummarySection';
import * as intent from '../../manualHistory/conversationHistoryIntent';
import { conversationTemplateTarget } from '../../ragConversation/conversationTemplateTarget';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { proposeOwnedComposerFeature } from './resolveComposerHealthPattern';
import { createConversationDailyReport } from './conversationDailyReport';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { runDiseaseHypothesisAnalysis } from '../../diseaseHypotheses/task';
import type { AiFeatureServiceDependencies } from './featureServiceDependencies';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { requireSelectedAi } from './provider';
import type { createRagConversationService } from './ragConversationService';
import { createHealthSummaryService } from './healthSummaryService';
import { createConversationHealthSummary } from './conversationHealthSummary';
import { captureNativeConversationSelectionWitness } from './conversationNativeSelectionWitness';
import { createConversationSessionOptions } from './conversationSessionOptions';
import { openSummaryStorage } from './symptomSummaryPersistence';
import { restoreHealthSummary } from './restoreHealthSummary';
import { operationRunId } from './featureRunIdentity';
import { appOrdinaryConversationMemory } from './appOrdinaryConversationMemory';
import { createConversationMediaToolSource } from './conversationMediaToolTurn';

type DailyReportInput = Parameters<typeof createConversationDailyReport>[0];
/** Wire only an explicit summary turn to its own generation, storage and retry operation. */
export function createConversationSummaryIntegration(input: {
  dailyReport?: DailyReportInput['feature'];
  dailyReportSources?: DailyReportInput['sources'];
  coldResume?: import('../../ragConversation/conversationSessionTypes').ConversationSessionOptions['coldResume'];
  consent: MultiAgentWorkflowOptions['consent'];
  ordinaryMemory?: boolean;
  dependencies: AiFeatureServiceDependencies;
  loadData: () => Promise<AiFeatureLocalData>;
  selectedAi: () => Promise<ReturnType<typeof requireSelectedAi>>;
  selectText?: () => Promise<ReturnType<typeof requireSelectedAi>>;
  registry: LocalEvidenceReferenceRegistry;
  diseaseRunner: typeof runDiseaseHypothesisAnalysis;
  sendRagMessage: ReturnType<typeof createRagConversationService>;
  loadSavedVisitQuestions: import('./featureServices').AiFeatureServices['loadSavedVisitQuestions'];
}) {
  const report =
    input.dailyReport && input.dailyReportSources
      ? createConversationDailyReport({
          feature: input.dailyReport,
          sources: input.dailyReportSources,
          registry: input.registry,
        })
      : undefined;
  const summarize = createConversationHealthSummary(
    createHealthSummaryService({
      selectedAi: input.selectedAi,
      loadData: input.loadData,
      registry: input.registry,
      consent: input.consent,
      runner: input.diseaseRunner,
      storage: input.dependencies.summaryStorage,
      createRunId: input.dependencies.createOperationRunId ?? operationRunId,
    }),
  );
  return {
    conversationSessionOptions: () =>
      createConversationSessionOptions({
        loadLocalData: input.loadData,
        ordinaryMemory: input.ordinaryMemory
          ? appOrdinaryConversationMemory
          : undefined,
        coldResume: input.coldResume,
        registry: input.registry,
        selectedAi: input.selectedAi,
        selectText: input.selectText,
        captureSelectionWitness: () =>
          captureNativeConversationSelectionWitness(
            input.dependencies.selectedAi,
          ),
        loadSavedVisitQuestions: input.loadSavedVisitQuestions,
        mediaTools: createConversationMediaToolSource({
          loadLocalData: input.loadData,
          registry: input.registry,
          consent: input.consent,
          createOperationRunId: input.dependencies.createOperationRunId,
        }),
        restoreHealthSummary: async reference =>
          restoreHealthSummary({
            reference,
            registry: input.registry,
            data: await input.loadData(),
            storage: await (
              input.dependencies.summaryStorage ?? openSummaryStorage
            )(),
          }),
      }),
    sendRagMessage: async (
      ...args: Parameters<ReturnType<typeof createRagConversationService>>
    ) => {
      const [question, history, signal, originalObserver, original] = args;
      const operationSignal = signal ?? new AbortController().signal;
      if (
        originalObserver?.selectedRecordingTranscript ||
        originalObserver?.selectedMaterial
      ) {
        if (
          operationSignal.aborted ||
          intent.hasConversationMemoryCommand(question)
        )
          return {
            status: 'failure',
            kind: operationSignal.aborted ? 'cancelled' : 'validation_failed',
          } as const;
        return input.sendRagMessage(...args);
      }
      // Existing local-only commands must never reach a remote provider.
      const protectedLocalInput =
        originalObserver?.inputOrigin === 'composer' &&
        !originalObserver.photoInput &&
        ((originalObserver.protectedLocalInput === true &&
          originalObserver.reportBookmark?.kind === 'daily-report') ||
          intent.hasConversationMemoryCommand(question));
      if (
        protectedLocalInput &&
        !isOnDeviceAppDataProvider(
          originalObserver?.expectedConversationModel?.providerId,
        )
      )
        return {
          status: 'failure',
          kind: operationSignal.aborted
            ? 'cancelled'
            : 'protected_memory_not_saved',
          discardUnverifiedDraft: true,
        } as const;
      // This newly recognized cue is about current authored text, never about
      // the selected summary or a report left attached to a previous turn.
      const reminder = protectedLocalInput
        ? intent.currentStatementReminder(question)
        : undefined;
      if (reminder) {
        if (!reminder.statement || operationSignal.aborted)
          return {
            status: 'failure',
            kind: operationSignal.aborted
              ? 'cancelled'
              : 'protected_memory_not_saved',
            discardUnverifiedDraft: true,
          } as const;
        return input.sendRagMessage(question, [], signal, {
          ...originalObserver,
          reportBookmark: undefined,
          possibilityBookmark: undefined,
          retainedHistory: undefined,
          archivedAnswerMemoryTarget: null,
          protectedLocalInput: true,
          suppressContextualOpening: true,
        });
      }
      const scopedMemory = await rememberHealthSummarySection({
        question,
        protectedRequest: protectedLocalInput,
        observer: originalObserver,
        signal: operationSignal,
        loadData: input.loadData,
        select: input.selectedAi,
        consent: input.consent,
      });
      if (scopedMemory && typeof scopedMemory !== 'string') return scopedMemory;
      // Ordinary discussion does not lend the last report bookmark authority.
      // Its existing sender, intent, and current model stay unchanged.
      let observer =
        scopedMemory === 'ordinary' && originalObserver
          ? { ...originalObserver, reportBookmark: undefined }
          : originalObserver;
      if (protectedLocalInput || scopedMemory === 'whole-summary')
        return input.sendRagMessage(question, history, signal, {
          ...observer,
          protectedLocalInput: true,
          suppressContextualOpening: true,
        });
      let context = original;
      const admission = observer?.modelTemplateAdmission;
      if (
        admission &&
        (!context || context.intent === 'conversation') &&
        !context?.appointmentId &&
        !context?.dailyReport
      ) {
        const proposed = await proposeOwnedComposerFeature({
          question,
          signal: operationSignal,
          observer,
          select: input.selectText ?? input.selectedAi,
          consent: input.consent,
        });
        // Only the already-started ordinary proposal can continue without
        // foreground UI. New typed template actions retain foreground admission.
        const backgroundOrdinary =
          !admission.current() &&
          proposed?.intent === 'ordinary' &&
          admission.retainedRouteCurrent?.() === true &&
          (await originalObserver?.templateProposalOwner?.routing?.recheck(
            operationSignal,
          )) === true &&
          admission.retainedRouteCurrent() &&
          originalObserver?.templateProposalOwner?.routing?.current() === true;
        if (
          operationSignal.aborted ||
          (!admission.current() && !backgroundOrdinary) ||
          originalObserver?.expectedConversationModel?.isCurrent?.() ===
            false ||
          proposed?.ownerChanged ||
          (proposed?.intent !== undefined &&
            !backgroundOrdinary &&
            !originalObserver?.templateProposalOwner?.current())
        )
          return { status: 'failure', kind: 'cancelled' } as const;
        if (proposed?.runPattern) return proposed.runPattern();
        const target = conversationTemplateTarget(
          proposed?.intent,
          admission,
          Boolean(report),
        );
        // The local proposal returns an action only. When no template
        // takes ownership, it did not display an opening and cannot replace the
        // ordinary on-device turn's existing reviewed opening.
        if (proposed?.spent && (target || !proposed.localActionOnly))
          observer = { ...observer, suppressContextualOpening: true };
        if (target?.intent === 'visit-questions' && admission.prepareVisit)
          return admission.prepareVisit(
            question,
            history,
            signal,
            observer,
            target,
          );
        if (target) context = target;
      }
      if (
        context?.intent === 'daily-report' &&
        context.reportRequest &&
        !observer?.photoInput
      )
        return report
          ? report(
              question,
              context.reportRequest,
              operationSignal,
              observer,
              context.directDailyReportRequest === true,
            )
          : ({ status: 'failure', kind: 'unavailable' } as const);
      return context?.intent === 'health-summary' && !observer?.photoInput
        ? summarize({ question }, operationSignal, observer)
        : input.sendRagMessage(question, history, signal, observer, context);
    },
  };
}
