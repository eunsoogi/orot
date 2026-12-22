export {
  generateConversationTemplateProposal,
  type ConversationTemplateProposal,
  type ConversationTemplateUrgency,
} from './multiAgent/conversationTemplateProposal';
export type { StreamedEvidenceLookup } from './multiAgent/initialToolResponseContract';
export { createInitialReplyDeadline } from './multiAgent/initialReplyDeadline';
export { generateContextualInitialReply } from './multiAgent/contextualInitialReply';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';
export { extractTranscriptRecap } from './recap/extract';
export { runDailyReportWorkflow } from './dailyReportWorkflow';
export type { RecapExtractionOptions, RecapExtractionOutcome } from './recap/extract';
export { createProductionChatModel, invokeProductionRequest } from './langchain/production';
export { isOutputLengthLimited, isNativeModelSafetyRefusal } from './langchain/chatModelSupport';
export { isNativeModelRateLimited } from './langchain/chatModelSupport';
export {
  createLocalRecordQueryService,
  LOCAL_MEMORY_MAX_RESULTS,
  LOCAL_OBSERVATION_QUERY_TYPES,
  LOCAL_QUERY_MAX_RANGE_MS,
  LOCAL_QUERY_MAX_ROWS,
} from './localRecordQueryService';
export { createLocalRecordQueryTools } from './localRecordQueryTools';
export { SqliteCheckpointSaver } from './sqliteCheckpointSaver';
export { runEncounterProcessingGraph } from './encounter/graph';
export {
  encounterCanonical,
  encounterReferences,
  requireEncounterActive,
  validateEncounterApproval,
  validateEncounterCandidates,
} from './encounter/validation';
export type {
  EncounterApproval,
  EncounterCandidate,
  EncounterConflict,
  EncounterEvidence,
  EncounterGraphOptions,
  EncounterGraphPort,
  EncounterGraphResult,
  EncounterPending,
  EncounterSegment,
  EncounterTranscript,
} from './encounter/contracts';
export { runMultiAgentWorkflow } from './multiAgent/workflow';
export { observeUntilAbort } from './multiAgent/operationObservation';
export { deferEvidenceAdapter } from './multiAgent/modelCallFreshness';
export {
  withAuditedLocalStagedCompletion,
  type AuditedLocalStagedCompletion,
} from './multiAgent/auditedLocalStagedCompletion';
export type { AuditedOwnerPeriodProof } from './multiAgent/auditedKnownReadCoverage';
export {
  bindOwnedLiveFinalizedRequest,
  canPrepareLiveActions,
  runOwnedLiveGraphTool,
  type OwnedLiveGraphToolOptions,
} from './multiAgent/ownedLiveGraphTool';
export { bindOwnedLiveStoredTarget } from './multiAgent/ownedLiveStoredTarget';
export {
  createLiveToolManifest,
  type LiveDelegation,
  type LiveToolBatch,
  type LiveToolCall,
} from './multiAgent/ownedLiveConversationTools';
export { extractPartialJsonStringAtPath } from './multiAgent/streamProjection';
export {
  createLocalObservationEvidenceTool,
  createLocalTranscriptEvidenceTool,
} from './multiAgent/localQueryEvidence';
export { createEuropePmcEvidenceSearchTool } from './multiAgent/externalMedicalEvidence';
export { isUnavailableLiteratureCoverage } from './multiAgent/externalMedicalAuthorization';
export type {
  EuropePmcAdapterPublication,
  EuropePmcAdapterSearchResult,
  EuropePmcEvidenceServicePort,
} from './multiAgent/externalMedicalEvidence';
export type {
  AllowedEvidenceScope,
  ConsentDecision,
  EvidenceBatch,
  EvidenceCoverage,
  EvidenceItem,
  EvidenceNeed,
  EvidenceSearchOutcome,
  EvidenceReference,
  EvidenceSearchRequest,
  EvidenceSearchTool,
  EvidenceSourceKind,
  ExecutionConsentPort,
  ExternalMedicalQueryConsentDecision,
  ExternalMedicalQueryConsentPort,
  ExternalMedicalQueryConsentRequest,
  MultiAgentBudget,
  MultiAgentCheckpointState,
  MultiAgentExecutionIdentity,
  MultiAgentInvocation,
  MultiAgentPhase,
  MultiAgentProgressEvent,
  MultiAgentResponderStreamEvent,
  MultiAgentRunResult,
  MultiAgentWorkflowOptions,
  OutboundProcessingRequest,
  TaskClarificationValue,
  TaskResponderContract,
  TaskResponderInput,
  TaskResultValidation,
} from './multiAgent/contracts';
export type { EvidenceSearchRuntime } from './multiAgent/evidenceContracts';
export type { ConversationLayoutSkeleton } from './multiAgent/responderStreamEvent';
export { DEFAULT_MULTI_AGENT_BUDGET, MAX_MULTI_AGENT_BUDGET } from './multiAgent/contracts';
export {
  createConversationToolEventBuffer,
  inspectConversationToolEvent,
  projectConversationToolEvent,
  mergeConversationToolEvents,
  type ConversationToolEvent,
  type ConversationToolStatus,
  type ToolSourceReference,
} from './multiAgent/toolEvents';
export { declaredResultTurn, type DeclaredResultTurn } from './multiAgent/declaredResultTurn';
export type {
  LocalAppointmentQueryResult,
  LocalMemoryHit,
  LocalMemoryQueryResult,
  LocalMemoryReader,
  LocalMedicationQueryResult,
  LocalObservationQueryType,
  LocalQueryResult,
  LocalQueryWindow,
  LocalRecordQueryService,
  LocalRecordQueryStorage,
  LocalStaleTranscriptArtifact,
  LocalTranscriptQueryResult,
} from './localRecordQueryService';
export type AgentGraphNode = 'increment' | 'double';
export type AgentGraphState = {
  value: number;
  nodeRuns: AgentGraphNode[];
};
const State = Annotation.Root({
  value: Annotation<number>(),
  nodeRuns: Annotation<AgentGraphNode[]>({
    reducer: (current, update) => current.concat(update),
    default: () => [],
  }),
});
function createStatefulGraphBuilder() {
  return new StateGraph(State)
    .addNode('increment', (state) => ({
      value: state.value + 1,
      nodeRuns: ['increment'],
    }))
    .addNode('double', (state) => ({
      value: state.value * 2,
      nodeRuns: ['double'],
    }))
    .addEdge(START, 'increment')
    .addEdge('increment', 'double')
    .addEdge('double', END);
}
type StatefulGraphCompileOptions = Parameters<
  ReturnType<typeof createStatefulGraphBuilder>['compile']
>[0];
export function createStatefulTwoNodeGraph(options?: StatefulGraphCompileOptions) {
  return createStatefulGraphBuilder().compile(options);
}

export {
  createMultiAgentPauseController,
  isMultiAgentCheckpointResumable,
} from './multiAgent/workflowPause';
export type { MultiAgentPauseController, MultiAgentPausedResult } from './multiAgent/workflowPause';
export type {
  WorkflowOperationJournal,
  WorkflowOperationIdentity,
  WorkflowOperationRecord,
  WorkflowSteeringAppliedReceipt,
} from './multiAgent/workflowOperationJournal';

export type { PreparedEvidenceSearch } from './multiAgent/evidenceContracts';
export { isUnavailableReadCoverage, validateEvidenceBatch } from './multiAgent/evidence';
export type { LocalActionTool } from './multiAgent/actionContracts';
export { preparePendingActionRecovery } from './multiAgent/pendingActionRecoveryOptions';

export type { CoverageDiagnosticCode } from './multiAgent/coverageDiagnostics';

export { isExecutionConsentCurrent } from './multiAgent/consentCurrentness';
export { guardProviderAuthorization } from './multiAgent/authorizedProvider';
export {
  ANALYSIS_CONTEXT_TOKENS,
  ANALYSIS_RESPONSE_RESERVE,
  AnalysisContextBudgetError,
  analysisContextWindow,
  estimatedMessagesTokens,
  estimatedTextTokens,
  fitsAnalysisContext,
  fitsRoutedAnalysisContext,
  fitsProviderReportInput,
} from './multiAgent/analysisContextBudget';
export {
  NativeContextTokenMeter,
  fitsSelectedAnalysisContext,
  nativeContextMeter,
  nativeTokenMeter,
} from './multiAgent/nativeContextTokens';
export { authorizeModelCall } from './multiAgent/modelAuthorization';
export {
  bindNativeReportContext,
  nativeReportContext,
  type NativeReportContext,
} from './multiAgent/nativeReportContext';
export { guidedSchema as nativeToolParameterSchema } from './multiAgent/guidedSchema';
export { conversationNativeToolDefinition } from './multiAgent/guidedSchema';
export {
  ImageInputChatModel,
  imageAnalysisMessage,
  type ImageInputFence,
} from './imageInput/imageInputChatModel';
export {
  runImageAnalysisWorkflow,
  type ImageAnalysisWorkflowSteps,
} from './imageInput/imageAnalysisWorkflow';
export type {
  ConversationCheckpointPublication,
  ConversationCheckpointRead,
  ConversationContextFallbackReason,
  ConversationContextPorts,
  ConversationContextResult,
  ConversationContextTurn,
  ConversationPrefixWitness,
  ConversationPromptContext,
  ConversationSummaryInput,
  ConversationSummaryOutcome,
} from './conversationContext/contracts';
export {
  MAX_CONVERSATION_SUMMARY_BYTES,
  MIN_VERBATIM_TAIL_TURNS,
  MIN_CONVERSATION_SUMMARY_ROOM_TOKENS,
} from './conversationContext/compactionPlan';
export {
  conversationSummaryFits,
  conversationSummaryRequest,
  nativeConversationSummaryFits,
  createConversationSummarizer,
  type ConversationSummaryBound,
} from './conversationContext/summaryRequest';
export { prepareConversationContext } from './conversationContext/contextWorkflow';
export { readStagedConsultedSources } from './multiAgent/stagedConsultedFinal';
export { utf8ByteLength } from './multiAgent/protocol';
