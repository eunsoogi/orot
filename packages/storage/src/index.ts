export { bindRecordingToUnchangedVisit } from './automaticRecapBinding';
export { timeOwnedSqlTransaction, timeSqlWork } from './ownedSqlTiming';
export type { OwnedSqlPhase, SqlTimingObserver } from './ownedSqlTiming';
export type { SourceDeletionTimingPhase } from './sourceEvidenceDeletion';

export type { AutomaticVisitSnapshot } from './automaticRecapBinding';
export { STORAGE_TABLES, isRecordKind, parseRecord } from './contracts';
export { bindRecordingToVisit, readRecapBinding, unbindRecordingFromVisit } from './recapBinding';
export { loadCurrentRecapInput } from './recapInput';
export { everyRecordMarkedDeleted, markerMatchesKind, recordMarkedDeleted } from './deletionMarks';
export { listAbsentSourceIds, listUnusableSourceIds } from './recordSourcePresence';
export { visitRecordOutlivedSource, visitRecordsOutlivedSource } from './visitAnswerSourceDeletion';
export {
  cacheRecapResult,
  commitRecapResult,
  markRecapSaved,
  readCurrentRecapResult,
} from './recapResults';
export type { RecordKind, RecordMap, SyncCheckpoint } from './contracts';
export { CURRENT_SCHEMA_VERSION, runMigrations } from './migrations';
export {
  ExistingDatabaseFileMissingError,
  ExistingDatabaseKeyMissingError,
  PartialDatabaseFileSetError,
  resolveDatabaseKey,
} from './key';
export type { DatabaseFileState, RandomByteSource, SecureKeyStore } from './key';
export { initializeOpenedEncryptedStorage, openEncryptedStorage } from './open';
export { prepareOpenedEncryptedDatabase } from './prepareOpenedEncryptedDatabase';
export type { OpenEncryptedStorageOptions } from './open';
export {
  listRecentSourcePage,
  readMedicalDocumentCatalogPage,
  readMedicalDocumentCatalogSource,
} from './recentSourcePage';
export type { RecentSourceCursor, RecentSourceRow } from './recentSourcePage';
export {
  CALENDAR_IMPORT_OFF_CHECKPOINT,
  keptLocalCheckpoints,
  keptLocalTables,
  LOCAL_DATA_CLEAR_CHECKPOINT,
  restartedLocalTables,
} from './localDataSweep';
export { createRecordRepository } from './repository';
export {
  decodeStoredRecord,
  insertAbsentDoseEvents,
  insertAbsentHealthObservations,
  listReadableStoredRecords,
  readStoredRecordsByIds,
} from './recordPersistence';
export {
  createPersistedEvidenceSnapshotReader,
  noteDatabaseEvidenceMutation,
  readDatabaseEvidenceRevision,
} from './evidenceChunkCacheState';
export type {
  PersistedEvidenceSnapshotReader,
  RawStoredRecordRow,
} from './evidenceChunkCacheState';
export { createVisitQuestionRecordRepository } from './visitQuestionRecords';
export { readVisitQuestionRevision } from './visitQuestionRecordValidation';
export type {
  VisitQuestionRecordRepository,
  ManualVisitQuestionRecordInput,
  AutomaticVisitQuestionRecordOptions,
} from './visitQuestionRecordContracts';
export type { RecordRepository, RecordWriter } from './repository';
export { createLocalRecordQueryRepository } from './localQueries';
export {
  DEFAULT_LOCAL_QUERY_ROWS,
  LOCAL_OBSERVATION_QUERY_TYPES,
  MAX_LOCAL_QUERY_RANGE_MS,
  MAX_LOCAL_QUERY_ROWS,
  parseLocalQueryWindow,
} from './localQueryContracts';
export type {
  LocalMedicationDefinitionQueryResult,
  LocalObservationQueryType,
  LocalQueryResult,
  LocalQueryWindow,
  LocalRecordQueryRepository,
  NextCalendarAppointmentResult,
  TranscriptQueryResult,
} from './localQueryContracts';
export type { StaleTranscriptArtifact, TranscriptEvidenceRepository } from './transcriptEvidence';
export { createAppointmentRepository } from './appointments';
export type { Appointment } from '@orot/domain';
export { createLangGraphCheckpointStorage } from './checkpointStorage';
export { installCheckpointSchema, requireLiveCheckpointSource } from './sourceLinkedCheckpoints';
export type {
  CheckpointBundle,
  LangGraphCheckpointStorage,
  StoredCheckpoint,
  StoredCheckpointWrite,
} from './checkpointStorage';
export type {
  AppointmentChanges,
  AppointmentRepository,
  AppointmentRepositoryOptions,
  CalendarAppointmentInput,
  ManualAppointmentInput,
} from './appointments';
export {
  createManualHistoryRepository,
  autoLocalConversationMemoryIdPrefix,
  isAutoLocalConversationMemoryId,
  localConversationMemoryIdPrefix,
  isLocalConversationMemoryId,
} from './manualHistory';
export type {
  ManualHistoryRepository,
  ManualHistoryRepositoryOptions,
  NewManualHistoryEntry,
} from './manualHistory';
export { SymptomEntrySchema, SymptomEntryStatusSchema } from '@orot/domain';
export type { SymptomEntry, SymptomEntryStatus } from '@orot/domain';
export type {
  EvidenceSpanRepository,
  HashedSourceRecord,
  LocatedEvidenceSpan,
  SourceRecordRepository,
} from './sourceEvidence';
export type { SqlDatabase, SqlExecutor, SqlResult, SqlTransaction, SqlValue } from './sql';

export type {
  HealthObservationCursor,
  HealthObservationPage,
  HealthObservationPageLoader,
} from './healthObservationPages';
export type {
  HealthObservationPageFilter,
  HealthObservationPageCategory,
} from './healthObservationPageFilter';
export { localQueryTimestampKey, localQueryTimestampKeyExpression } from './localQueryTimestamp';
export type { HealthMedicationPage, HealthMedicationPageRequest } from './healthMedicationPages';

export { manualHistoryEvidenceLaneLimits } from './manualHistoryEvidenceLanes';
export { insertManualHistoryEntry, readManualHistoryEntry } from './manualHistoryPersistence';

export {
  appleDerivedHeartRateCategories,
  appleDerivedHeartRatePredicate,
  classifyAppleDerivedHeartRate,
  isAppleDerivedHeartRateCategory,
} from './appleDerivedHeartRate';
export type { AppleDerivedHeartRateCategory } from './appleDerivedHeartRate';

export type {
  HealthObservationMonthChart,
  HealthObservationMonthChartLoader,
} from './healthObservationMonthChart';
export type { HealthObservationMonthWindow } from './healthObservationMonthQuantity';
export { healthObservationSensorIdentitySql } from './healthObservationSensorIdentity';

export { isCalendarClassificationWitness } from './calendarClassificationCache';
export type {
  CalendarClassificationWitness,
  CalendarClassificationCache,
  CachedCalendarDecision,
} from './calendarClassificationCache';

export {
  fallbackProvenance,
  periodRecordKinds,
  periodRecordingIndex,
  periodRemovalIndexDefinitions,
  singletonProvenance,
  singletonProvenanceValue,
} from './periodProvenanceIndexes';
export { isRecordRepositoryForDatabase } from './recordRepositoryOwner';

export {
  isCanonicalWorkoutDisplayRecord,
  isCanonicalWorkoutDisplayRowSql,
} from './healthWorkoutDisplayIdentity';

export { selectDisplayStepPackets, type DisplayStepPacket } from './healthStepDisplayPackets';

export {
  readVisitPreparation,
  saveVisitPreparation,
  type VisitPreparation,
} from './visitPreparation';
export * from './mealRecords';
export { readMealDay } from './mealDayRead';
export {
  countMealsInPeriod,
  readMealPeriod,
  readMealCitationFacts,
  type PeriodMeal,
} from './mealPeriod';
export * from './mealPhotoRecords';
export * from './mealDeletion';
export * from './mealPhotoExclusions';
export * from './customFoods';
export { createMealTables } from './mealMigrations';
