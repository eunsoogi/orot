import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import type { HealthContextScope } from '../../healthEvidence/healthContext/scope';
import type { ManualHistoryEvidence } from '@orot/domain';
import type { ArtifactMetadata } from '../../healthEvidence/artifactDiscovery';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ResearchArtifact } from '../../storage/researchArtifactStorage';

/** Original rows and computed period sources have distinct storage and revalidation contracts. */
export type EvidenceSourceDocument =
  | {
      readonly sourceKind: 'conversation_photo';
      readonly requestId: string;
      readonly sourceId: string;
      readonly contentHash: `sha256:${string}`;
      readonly section: import('../../medicalDocuments/medicalDocumentNativeBridge').MedicalDocumentTextSection;
    }
  | {
      /** A photo sent earlier in Conversation or a recorded meal that a
       * feature used. Opening it reads no image: a photo shows its saved
       * attachment label and the short visual description the app kept, a
       * meal shows its current time, slot and menu names. */
      readonly sourceKind: 'conversation_evidence';
      readonly source: import('@orot/domain').VisitQuestionConversationSource;
      /** Ephemeral route-owned reader; never part of a saved result or tool payload. */
      readonly photo?: {
        readonly current: () => boolean;
        readonly subscribe: (retire: () => void) => () => void;
        readonly read: (signal: AbortSignal) => Promise<string | undefined>;
      };
      readonly meal?: {
        readonly time: string;
        readonly slot: string;
        readonly menuNames: readonly string[];
      };
    }
  | {
      readonly sourceKind: 'health_context_period';
      readonly scope: HealthContextScope;
      readonly report: HealthContextReport;
      /** The original tool filter is intentionally not retained. */
      readonly filterRedacted?: boolean;
    }
  | {
      readonly sourceKind: 'personal_record';
      readonly records: readonly LocalHealthEvidenceRecord[];
    }
  | {
      readonly sourceKind: 'manual_history';
      readonly evidence: ManualHistoryEvidence;
    }
  | {
      readonly sourceKind: 'generated_artifact';
      readonly metadata: ArtifactMetadata & {
        readonly inputLineage?: 'complete' | 'unknown';
      };
      readonly analysis: DiseaseHypothesisAnalysis;
      readonly sourceStatus: 'current' | 'changed' | 'unknown';
    }
  | {
      readonly sourceKind: 'generated_artifact';
      readonly metadata: ArtifactMetadata;
      readonly research: ResearchArtifact;
      readonly sources: readonly EvidenceReference[];
      readonly sourceStatus: 'unknown';
    }
  | {
      readonly sourceKind: 'generated_artifact';
      readonly metadata: ArtifactMetadata;
      readonly conversation: {
        readonly question: string;
        readonly answer: string;
      };
      readonly sources: readonly EvidenceReference[];
      readonly sourceStatus: 'current' | 'changed' | 'unknown';
    }
  | {
      readonly sourceKind: 'reviewed_memory';
      readonly record: PersistedMemoryRecord;
    };

export type EvidenceSourceReadResult =
  | {
      readonly status: 'available';
      readonly document: EvidenceSourceDocument;
      /** Display-only owner witness for an already admitted archived citation. */
      readonly retainedSourceCurrent?: () => boolean;
    }
  | {
      readonly status: 'missing' | 'changed' | 'unavailable';
      readonly reason?: 'unverifiable_legacy_period';
    };
