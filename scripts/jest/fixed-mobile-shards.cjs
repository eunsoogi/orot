/**
 * The longest mobile test files, each with the shard that runs it (#4788). Every other file runs in the
 * shard that Jest gives it. This list names files and shards only; recorded times stay out of the repository.
 * docs/development.md tells how to renew it.
 */
module.exports = Object.freeze({
  'src/storage/__tests__/continuedFromAnotherMemoryWithSnapshot.sqlite.test.ts': 1,
  'src/storage/__tests__/pausedWithoutSourceWithSnapshot.sqlite.test.ts': 1,
  'src/aiFeatures/integration/__tests__/OverviewUrgentTemplateGate.sqlite.test.tsx': 2,
  'src/storage/__tests__/lateRecoveryWrite.sqlite.test.ts': 2,
  'src/storage/__tests__/stateDuringPauseWithSnapshot.sqlite.test.ts': 2,
  'src/agent/visitQuestions/__tests__/reviewMemoryClosedLater.sqlite.test.ts': 3,
  'src/storage/__tests__/pausedMemoryText.sqlite.test.ts': 3,
  'src/localDataClear/__tests__/localDataClearFailures.sqlite.test.ts': 4,
  'src/storage/__tests__/continuedWithoutSourceWithSnapshot.sqlite.test.ts': 4,
  'src/storage/__tests__/endDuringPauseWithSnapshot.sqlite.test.ts': 4,
  'src/aiFeatures/integration/__tests__/overviewAnswerConnection.sqlite.test.ts': 6,
  'src/storage/__tests__/pausedWithoutSourceWithoutSnapshot.sqlite.test.ts': 6,
  'src/agent/visitQuestions/__tests__/reviewMemoryOverMemory.sqlite.test.ts': 7,
  'src/aiFeatures/integration/__tests__/visitQuestionsRegeneration.sqlite.test.tsx': 7,
  'src/storage/__tests__/deletionDuringAnswer.sqlite.test.ts': 7,
  'src/aiFeatures/integration/__tests__/closedAnswerRequests.sqlite.test.ts': 8,
  'src/storage/__tests__/lateRecoveryWriteWithoutSource.sqlite.test.ts': 8,
  'src/storage/__tests__/runningMemoryText.sqlite.test.ts': 8,
  'src/storage/__tests__/continuedFromAnotherMemoryWithoutSnapshot.sqlite.test.ts': 9,
  'src/storage/__tests__/continuedFromDeletedMemoryWithoutSnapshot.sqlite.test.ts': 9,
  'src/storage/__tests__/continuedWithoutSourceWithoutSnapshot.sqlite.test.ts': 10,
  'src/voiceConversation/__tests__/LiveLookupCitedSources.sqlite.test.ts': 10,
  'src/ragConversation/__tests__/PhotoAnswerAfterDeparture.sqlite.test.tsx': 11,
  'src/ragConversation/__tests__/UnsentQuestionStages.sqlite.test.tsx': 12,
  'src/storage/__tests__/lateInstructionWrite.sqlite.test.ts': 12,
  'src/storage/__tests__/lateWriteWithoutSource.sqlite.test.ts': 12,
  'src/storage/__tests__/deletionDuringPause.sqlite.test.ts': 13,
  'src/storage/__tests__/questionOverDeletedRecord.sqlite.test.ts': 13,
  'src/storage/__tests__/continuedFromDeletedMemoryWithSnapshot.sqlite.test.ts': 14,
  'src/storage/__tests__/endDuringPause.sqlite.test.ts': 14,
});
