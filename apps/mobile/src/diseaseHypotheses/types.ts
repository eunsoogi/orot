import type { PossibilityPhotoSources } from './possibilityPhotoSources';
import type { MultiAgentRunResult } from '@orot/agent-runtime';
import type { EvidenceReference } from '@orot/agent-runtime';

// Six bounded personal-record topics and up to two separate publication-context sections.
export const MAX_SYMPTOM_SUMMARY_SECTIONS = 8;

export interface DiseaseHypothesis {
  readonly title: string;
  readonly summary: string;
  readonly supportingEvidence: readonly EvidenceReference[];
  readonly contraryEvidence: readonly EvidenceReference[];
  readonly uncertainty: string;
  readonly missingData: readonly string[];
}

export interface DiseaseHypothesisAnalysis {
  readonly omittedUnsupportedContent?: boolean;
  readonly incompleteEvidence?: boolean;
  readonly savedSummary?:
    | {
        readonly status: 'saved';
        readonly id: string;
        readonly createdAt: string;
        readonly modelName: string;
        readonly sourceChanged?: boolean;
        /** Current imported documents this saved summary does not reflect, with the reason; display only. */
        readonly documentNotices?: readonly string[];
        readonly contentReviewIssues?: readonly (
          'prescription' | 'sleep_count' | 'step_unit' | 'sleep_duration'
        )[];
      }
    | { readonly status: 'failed' | 'source_unavailable' };
  readonly presentation?: 'symptom_summary';
  /** App-written list of the Conversation photos a new possibility run used
   * as non-citable context: one line per attachment label with its count.
   * The model never writes or cites it. */
  readonly conversationPhotos?: readonly string[];
  readonly possibilityPhotoSources?: PossibilityPhotoSources;
  readonly hypotheses: readonly DiseaseHypothesis[];
}

export type DiseaseHypothesisRunOutcome =
  | {
      readonly status: 'incomplete_inventory';
      readonly reason: 'unavailable' | 'incomplete';
    }
  | {
      readonly status: 'workflow';
      readonly result: MultiAgentRunResult<DiseaseHypothesisAnalysis>;
    };
