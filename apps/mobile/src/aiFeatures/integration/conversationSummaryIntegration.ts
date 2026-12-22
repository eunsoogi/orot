import { rememberHealthSummarySection } from './rememberHealthSummarySection';
import { namesGeneratedSave } from '../../conversationTools/generatedSaveRequest';
import * as intent from '../../manualHistory/conversationHistoryIntent';
import { conversationTemplateTarget } from '../../ragConversation/conversationTemplateTarget';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { proposeOwnedComposerFeature } from './resolveComposerHealthPattern';
import { createConversationDailyReport } from './conversationDailyReport';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { AiFeatureServiceDependencies } from './featureServiceDependencies';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { requireSelectedAi } from './provider';
import type { createRagConversationService } from './ragConversationService';
import { captureNativeConversationSelectionWitness } from './conversationNativeSelectionWitness';
import { createConversationSessionOptions } from './conversationSessionOptions';
import { openSummaryStorage } from './symptomSummaryPersistence';
import { restoreHealthSummary } from './restoreHealthSummary';
import { appOrdinaryConversationMemory } from './appOrdinaryConversationMemory';

type DailyReportInput = Parameters<typeof createConversationDailyReport>[0];
/** Wire typed conversation turns to their template owners. Health Record
 * Summary was removed: saved summaries are only restored for reading here,
 * and no turn creates a new one. */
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
  selectRetainedSession?: (
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof requireSelectedAi>>;
  registry: LocalEvidenceReferenceRegistry;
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
        selectRetainedSession: input.selectRetainedSession,
        captureSelectionWitness: () =>
          captureNativeConversationSelectionWitness(
            input.dependencies.selectedAi,
          ),
        loadSavedVisitQuestions: input.loadSavedVisitQuestions,
        consent: input.consent,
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
        originalObserver?.selectedMaterial ||
        originalObserver?.selectedHealthRecords ||
        originalObserver?.selectedLocalFile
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
      const typed =
        originalObserver?.inputOrigin === 'composer' &&
        !originalObserver.photoInput;
      const dailySave =
        typed &&
        originalObserver.protectedLocalInput === true &&
        originalObserver.reportBookmark?.kind === 'daily-report';
      // "Save this answer" names a stored original and states nothing about
      // the user, so every selected model gets it like any other message.
      const memoryCommand =
        typed &&
        !dailySave &&
        (intent.isReferentialHistoryCommand(question) ||
          namesGeneratedSave(question));
      const protectedLocalInput =
        dailySave ||
        (typed &&
          !memoryCommand &&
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
        protectedRequest: protectedLocalInput || memoryCommand,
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
      if (
        protectedLocalInput ||
        memoryCommand ||
        scopedMemory === 'whole-summary'
      )
        return input.sendRagMessage(question, history, signal, {
          ...observer,
          ...(memoryCommand && scopedMemory !== 'whole-summary'
            ? { memoryCommand }
            : { protectedLocalInput: true }),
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
        // A local proposal only returns an action. Without a template owner,
        // keep the ordinary on-device turn's reviewed opening.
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
              context.regenerateDailyReport,
            )
          : ({ status: 'failure', kind: 'unavailable' } as const);
      return input.sendRagMessage(question, history, signal, observer, context);
    },
  };
}
