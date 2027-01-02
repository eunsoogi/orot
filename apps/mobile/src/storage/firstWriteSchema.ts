import { installCheckpointSchema, type SqlExecutor } from '@orot/storage';
import { setupAssistantAppearance } from '../assistantAppearance/appearanceSchema';
import { setupMealMenuAutoAnalysis } from '../diet/mealMenuAutoAnalysisSetting';
import { setupReplyNotificationClaims } from '../replyNotifications/replyNotificationLedger';
import { setupMemoryPeriodAttestation } from './agentMemoryPeriodAttestation';
import { setupCalendarAccessRecord } from './calendarAccessRecord';
import { setupCarriedSummary } from './carriedSummarySchema';
import { setupConversationActiveModel } from './continuousConversationStorage';
import { setupConversationActionReceipts } from './conversationActionReceipt';
import { setupConversationActionRecoveryClaims } from './conversationActionRecoveryClaimSchema';
import { setupConversationActionRecovery } from './conversationActionRecoverySchema';
import { setupConversationChanges } from './conversationChangeSchema';
import { setupConversationMemorySwitch } from './conversationMemorySwitch';
import { setupConversationAnswerMemory } from './conversationAnswerMemoryStore';
import { setupTerminalAnswerBookmarks } from './conversationAnswerMemoryTerminalReceipt';
import { installConversationColdResume } from './conversationColdResumeSchema';
import { setupConversationDisplayPredecessor } from './conversationDisplayPredecessor';
import { setupHistoryOperationReceipts } from './conversationHistoryOperationReceipt';
import { setupConversationHistoryReceipts } from './conversationHistoryReceipts';
import { installConversationOperationJournal } from './conversationOperationJournalSchema';
import { setupConversationReadingPositionSchema } from './conversationReadingPositionSchema';
import { installConversationSteering } from './conversationSteeringSchema';
import { installConversationWorkflowCheckpointGuards } from './conversationWorkflowCheckpointGuards';
import { setupConversationWorkflowResume } from './conversationWorkflowResumeSchema';
import { closeResultsOverCorrectedTranscripts } from './correctedTranscriptResults';
import { setupDailyReportPending } from './dailyReportPendingSchema';
import { setupDailyReportWarmCheckpoints } from './dailyReportPreDispatchCheckpoint';
import { setupDeletedGeneratedVisitQuestions } from './deletePreparedVisitQuestions';
import { setupHeardCallAnswers } from './heardCallAnswerStore';
import { setupInferenceConsentReceipts } from './inferenceConsentStorage';
import { setupMealRecordSharing } from './mealRecordSharingStorage';
import { setupNonPeriodVisitMemoryAttestation } from './nonPeriodVisitMemoryAttestation';
import { setupMemoryEnrollments } from './ordinaryConversationMemoryEnrollment';
import { setupAuthoredVisitAnswerCapture } from './preserveAuthoredVisitAnswers';
import {
  installRagEmbeddingIndexes,
  installRagEmbeddingTables,
} from './ragEmbeddingDeletionStorage';
import { prepareVectorRevisions } from './ragVectorStoreRevision';
import { completeSavedMemorySources } from './savedMemorySourceSetup';
import { setupSavedConversationPossibilities } from './savedConversationPossibilityReference';
import { setupSavedVisitQuestionReferences } from './savedVisitQuestionReferences';
import { setupSettingsConsentGrants } from './settingsConsentCommitReceipt';
import { voicePairSelectionSchema } from './settingsVoicePairSelection';
import { setupSummaryWindowLinks } from './summaryWindowLink';
import { setupUserStatementMemoryGuards } from './userStatementMemoryGuards';
import { setupRetiredMemoryRecovery } from './retiredMemoryRecovery';
import { setupUnifiedConsentChoices } from './unifiedConsentChoices';
import { ensureStatementMemoryJobs } from './userStatementMemoryJobs';

/** Schema whose owners would otherwise create it with their first write.
 *
 * Records refuses a listed Conversation report once SQLite's schema version
 * moves, so a first write must not be what creates a table. Each owner keeps
 * its own idempotent setup for databases opened without this startup; add a
 * new owner's setup here as well. This installs definitions only: no record,
 * request, consent or resume row is read or written. The exceptions are
 * three first installations: setupRetiredMemoryRecovery marks requests to empty,
 * closeResultsOverCorrectedTranscripts closes earlier results, and
 * setupMealRecordSharing carries the earlier meal record switch over.
 *
 * Run it last in the startup schema transaction. Several triggers are only
 * installed on tables that already exist, and later entries watch tables of
 * earlier ones. */
export async function installFirstWriteSchema(tx: SqlExecutor) {
  for (const setup of [
    // Settings, consent and other single-owner tables.
    setupAssistantAppearance,
    setupMealMenuAutoAnalysis,
    setupReplyNotificationClaims,
    setupCalendarAccessRecord,
    setupInferenceConsentReceipts,
    setupSettingsConsentGrants,
    setupUnifiedConsentChoices,
    // After the grants. Its first installation reads the earlier switch from them.
    setupMealRecordSharing,
    setupMemoryEnrollments,
    setupConversationMemorySwitch,
    // Saved memory and the search cache.
    setupMemoryPeriodAttestation,
    setupNonPeriodVisitMemoryAttestation,
    setupUserStatementMemoryGuards,
    ensureStatementMemoryJobs,
    installRagEmbeddingTables,
    installRagEmbeddingIndexes,
    prepareVectorRevisions,
    // Conversation display, receipts and bookmarks.
    setupConversationActiveModel,
    setupConversationDisplayPredecessor,
    setupConversationReadingPositionSchema,
    setupConversationActionReceipts,
    setupConversationHistoryReceipts,
    setupHistoryOperationReceipts,
    setupConversationAnswerMemory,
    setupTerminalAnswerBookmarks,
    setupHeardCallAnswers,
    setupSavedConversationPossibilities,
    setupSavedVisitQuestionReferences,
    setupSummaryWindowLinks,
    // Watches the notes, the records and every kept answer or report above.
    setupConversationChanges,
    // Daily reports and prepared visit questions.
    setupDailyReportWarmCheckpoints,
    setupDailyReportPending,
    setupDeletedGeneratedVisitQuestions,
    setupAuthoredVisitAnswerCapture,
    // Interrupted turns: resumes, then the journal, then what watches both.
    setupConversationWorkflowResume,
    installCheckpointSchema,
    installConversationWorkflowCheckpointGuards,
    installConversationOperationJournal,
    installConversationSteering,
    installConversationColdResume,
    setupConversationActionRecovery,
    setupConversationActionRecoveryClaims,
    setupRetiredMemoryRecovery,
    // Watches conversations, daily reports, recaps and visits.
    setupCarriedSummary,
    // Once. Needs the current triggers of every saved result and of the summary.
    closeResultsOverCorrectedTranscripts,
    // Closes the results that cite a memory, so their triggers come first.
    completeSavedMemorySources,
  ])
    await setup(tx);
  await tx.execute(voicePairSelectionSchema);
}
