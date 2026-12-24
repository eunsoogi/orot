import type { RunnableConfig } from '@langchain/core/runnables';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { MultiAgentPhase } from './actionContracts';
import type {
  AllowedEvidenceScope,
  EvidenceBatch,
  EvidenceNeed,
  EvidenceReference,
  MultiAgentBudget,
} from './evidenceContracts';
import type { MultiAgentResponderStreamEvent } from './responderStreamEvent';

// This is the only domain state LangGraph may persist; prompts and record text stay outside it.
export interface MultiAgentCheckpointState {
  readonly actionContract?: string;
  readonly committedAction?: boolean;
  readonly committedActionReceipts?: readonly import('./committedActionReceipt').CommittedActionReceipt[];
  readonly operationRunId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly allowedScope: AllowedEvidenceScope;
  readonly budget: MultiAgentBudget;
  readonly phase: MultiAgentPhase;
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly researchCycles: number;
  readonly evidenceReferences: readonly EvidenceReference[];
  readonly evidenceNeed?: EvidenceNeed;
  readonly selectedToolId?: string;
  readonly pendingOperation?: {
    readonly kind: 'model' | 'tool';
    readonly operationKey: string;
  };
  readonly initialSearchStatus?:
    'pending' | 'success' | 'empty' | 'unavailable' | 'consent_required';
  readonly awaitingAuthorization?: string;
  readonly terminal: boolean;
}
export interface MultiAgentInvocation {
  readonly config?: RunnableConfig;
  readonly resumeFrom?: MultiAgentCheckpointState;
  readonly onApprovalWait?: (waiting: boolean, kind?: 'checkpoint-only') => void;
  readonly onModelApprovalWait?: (waiting: boolean) => 'checkpoint-only' | void;
  readonly pause?: import('./workflowPause').MultiAgentPauseController;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: MultiAgentProgressEvent) => void;
  /** Content-free actual tool lifecycle, excluding reasoning and unrestricted payloads. */
  readonly onToolEvent?: (event: import('./toolEvents').ConversationToolEvent) => void;
  readonly onReviewedInitialToolOpening?: import('./responderStreamEvent').ReviewedInitialToolOpeningObserver;
  readonly onTaskStreamEvent?: (event: MultiAgentResponderStreamEvent) => void;
  /** Local preparation observes the exact provider request; it must not export its private content. */
  readonly beforeTaskStream?: (
    input: {
      readonly request: LanguageModelRequest;
      readonly evidence: EvidenceBatch;
    },
    signal: AbortSignal,
  ) => Promise<void>;
  /** Fence an earlier preview before a new tool input is dispatched. */
  readonly beforeTaskInputChange?: (signal: AbortSignal) => Promise<void>;
}
export type MultiAgentProgressEvent =
  | {
      readonly type: 'model_started';
      readonly phase: 'task_response' | 'evidence_research' | 'revised_response';
    }
  | {
      readonly type: 'evidence_search';
      readonly status: 'started' | 'completed' | 'failed' | 'cancelled';
      readonly sourceKind: import('./evidenceContracts').EvidenceSourceKind;
    };
