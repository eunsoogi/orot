import {
  createLangGraphCheckpointStorage,
  createRecordRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { createMealMenuAutoAnalysisStore } from '../../diet/mealMenuAutoAnalysisSetting';
import { createReplyNotificationLedger } from '../../replyNotifications/replyNotificationLedger';
import { pendingSymptomDeletions } from '../../routes/legacySymptomDeletion';
import { storeCalendarAccess } from '../calendarAccessRecord';
import { continuousConversationStorage } from '../continuousConversationStorage';
import { bindConversationActionReceipt } from '../conversationActionReceipt';
import { setupConversationActionRecoveryClaims } from '../conversationActionRecoveryClaimSchema';
import { setupConversationActionRecovery } from '../conversationActionRecoverySchema';
import { setupConversationAnswerMemory } from '../conversationAnswerMemoryStore';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { setupConversationColdResume } from '../conversationColdResumeSchema';
import { recordConversationDisplayPredecessor } from '../conversationDisplayPredecessor';
import { setupHistoryOperationReceipts } from '../conversationHistoryOperationReceipt';
import { createConversationReadingPositionStorage } from '../conversationReadingPositionStorage';
import { setupConversationSteering } from '../conversationSteeringSchema';
import { setupConversationWorkflowCheckpointGuards } from '../conversationWorkflowCheckpointGuards';
import { createConversationWorkflowResumeStorage } from '../conversationWorkflowResumeStorage';
import { setupDailyReportPending } from '../dailyReportPendingSchema';
import { createInferenceConsentStorage } from '../inferenceConsentStorage';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../ordinaryConversationMemoryEnrollment';
import { preserveAuthoredVisitAnswers } from '../preserveAuthoredVisitAnswers';
import { SqlCipherRagEmbeddingStorage } from '../ragEmbeddingStorage';
import { prepareVectorRevisions } from '../ragVectorStoreRevision';
import { setupSavedVisitQuestionReferences } from '../savedVisitQuestionReferences';
import { createSettingsConsentStorage } from '../settingsConsentStorage';
import { voicePairSelectionSchema } from '../settingsVoicePairSelection';
import { saveWindowLink } from '../summaryWindowLink';
import { setupUserStatementMemoryGuards } from '../userStatementMemoryGuards';
import { enqueueManualHistoryMemory } from '../userStatementMemoryJobs';

// The shared test setup replaces this store with a configured one.
const { createAppearanceStore } = jest.requireActual<
  typeof import('../../assistantAppearance/appearanceStore')
>('../../assistantAppearance/appearanceStore');
const at = '2026-10-06T00:00:00.000Z';
const { signal } = new AbortController();
const manifest = {
  requestId: 'interrupted-turn',
  sessionId: 'selected',
  sessionVersion: 0,
  operationRunId: 'run',
  threadId: 'conversation-resume:interrupted-turn',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  recipient: 'synthetic-provider',
  inputIdentity: 'input',
  contextIdentity: 'context',
  scopeIdentity: 'scope',
  approvalIdentity: 'approval',
  budgetIdentity: 'budget',
  workflowVersion: '1',
};

/** The write an interrupted turn makes before its first graph step. */
export async function registerResume(database: SqlDatabase) {
  const requests = createConversationArtifactStorage(database);
  await requests.startRequest({
    id: manifest.requestId,
    sessionId: manifest.sessionId,
    sessionVersion: 0,
    question: 'Synthetic interrupted question',
    createdAt: at,
  });
  await createConversationWorkflowResumeStorage(
    database,
    async () => {},
    async () => true,
  ).register(manifest);
}

const inTransaction =
  (work: (tx: SqlExecutor) => Promise<unknown>) => (database: SqlDatabase) =>
    database.transaction(async tx => {
      await work(tx);
    });

/** Each write that needs schema of its own, through its owner's own code.
 * Startup must have installed that schema before any of them runs. */
export const firstWrites: [
  string,
  (database: SqlDatabase) => Promise<unknown>,
][] = [
  ['an interrupted turn', registerResume],
  [
    'a graph checkpoint',
    async database => {
      await createLangGraphCheckpointStorage(database, {
        sourceRecordId: 'synthetic-source',
      }).ensureSchema();
      await setupConversationWorkflowCheckpointGuards(database);
    },
  ],
  ['an added instruction', setupConversationSteering],
  ['a cold resume', setupConversationColdResume],
  [
    'an action recovery',
    inTransaction(async tx => {
      await setupConversationActionRecovery(tx);
      await setupConversationActionRecoveryClaims(tx);
    }),
  ],
  [
    'a saved action receipt',
    database =>
      database.transaction(async tx => {
        await bindConversationActionReceipt(
          tx,
          {
            operationRunId: 'run',
            operationKey: 'tool-1',
            requestId: 'request',
            sessionId: 'selected',
            sessionVersion: 0,
            sourceRequestId: 'request',
          },
          false,
        );
        await setupHistoryOperationReceipts(tx);
      }),
  ],
  [
    'a selected conversation model',
    database =>
      continuousConversationStorage(database, async () => {})(
        { providerId: 'synthetic-provider', modelId: 'synthetic-model' },
        'new-session',
        at,
        signal,
      ),
  ],
  [
    'a model change',
    async database => {
      await continuousConversationStorage(database, async () => {})(
        { providerId: 'synthetic-provider', modelId: 'synthetic-model' },
        'new-session',
        at,
        signal,
      );
      await database.transaction(tx =>
        recordConversationDisplayPredecessor(tx, {
          id: 'new-session',
          version: 0,
          generation: 0,
        }),
      );
    },
  ],
  [
    'a reading position',
    database =>
      createConversationReadingPositionStorage(database).read(
        'selected',
        () => true,
      ),
  ],
  [
    'a bookmarked answer and visit question',
    inTransaction(async tx => {
      await setupConversationAnswerMemory(tx);
      await setupSavedVisitQuestionReferences(tx);
    }),
  ],
  [
    'a linked summary window',
    inTransaction(tx => saveWindowLink(tx, 'typed', 'health-summary', 'stamp')),
  ],
  ['a pending daily report', inTransaction(setupDailyReportPending)],
  [
    'a deletion that keeps authored visit answers',
    inTransaction(tx => preserveAuthoredVisitAnswers(tx, async () => true)),
  ],
  [
    'an assistant appearance',
    database =>
      createAppearanceStore(async () => database).save({
        avatar: 'neutral',
        name: null,
      }),
  ],
  [
    'a menu analysis choice',
    database =>
      createMealMenuAutoAnalysisStore(database).write({ state: 'off' }),
  ],
  [
    'a reply notification',
    database => createReplyNotificationLedger(database).claim('request'),
  ],
  [
    'withdrawn Calendar access',
    database => storeCalendarAccess(database, 'denied'),
  ],
  [
    'a consent decision',
    async database => {
      await createInferenceConsentStorage(database).has('a'.repeat(64));
      await createSettingsConsentStorage(database).readReviewGrant(
        'conversation',
        'model',
      );
      await database.execute(voicePairSelectionSchema);
    },
  ],
  [
    'an automatic memory choice',
    async database => {
      for (const scope of [
        'reply-preferences',
        'authored-routine',
        'authored-note',
        'visit-questions-link',
      ] as const)
        await createOrdinaryConversationMemoryEnrollmentStore(
          database,
          scope,
        ).read();
    },
  ],
  [
    'a user statement memory',
    inTransaction(async tx => {
      await setupUserStatementMemoryGuards(tx);
      await enqueueManualHistoryMemory(tx, 'history');
    }),
  ],
  [
    'a search vector',
    async database => {
      await new SqlCipherRagEmbeddingStorage(database).prepare();
      await prepareVectorRevisions(database);
    },
  ],
  [
    'an interrupted symptom deletion',
    database => pendingSymptomDeletions(createRecordRepository(database)),
  ],
];
