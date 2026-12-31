import type { Appointment } from '@orot/domain';
import type { TextStyle } from 'react-native';
import type { ProviderSelection } from '../providers/selection/types';
import type { AiWorkflowObserver } from '../agent/workflowActivity';
import type { RefusedVisitQuestion } from '../agent/visitQuestions/saveRefusal';
import type { SavedQuestionReadFailureReason } from './savedQuestionRecovery';

/** A UI projection of an evidence link; the opaque citation remains intact for save and open callbacks. */
export interface NextVisitEvidenceReference {
  readonly sourceKind:
    | 'personal_record'
    | 'reviewed_memory'
    | 'generated_artifact'
    | 'external_medical';
  readonly sourceId: string;
  readonly effectiveTime: string | null;
  readonly reviewState: 'reviewed' | 'unreviewed' | 'unknown';
  readonly content: string;
  /** Fresh evidence keeps its locator; a saved citation may omit it. */
  readonly locator?: unknown;
}

/** The screen edits only question copy and priority; citation data is retained unchanged. */
export interface NextVisitQuestion<
  TReference extends NextVisitEvidenceReference = NextVisitEvidenceReference,
> {
  /** Retained through review; a restored row carries its expected saved revision. */
  readonly identity?: {
    readonly id: string;
    readonly expectedRevision?: string;
  };
  /** Legacy questions omit kind and retain their source-backed semantics. */
  readonly kind?: 'confirmed_fact' | 'clarification';
  /** Binds a source-free legacy review to its unchanged saved record. */
  readonly legacySource?: { readonly id: string; readonly revision: string };
  readonly questionText: string;
  readonly rationale: string;
  readonly priority: 'routine' | 'important';
  readonly citations: readonly TReference[];
  readonly generatedArtifactContext?: readonly TReference[];
  /** A saved question's cited documents that had no confirmed exam date. */
  readonly undatedDocumentIds?: readonly string[];
}

export type NextVisitQuestionUpdate<
  TReference extends NextVisitEvidenceReference = NextVisitEvidenceReference,
> = Partial<
  Pick<NextVisitQuestion<TReference>, 'questionText' | 'rationale' | 'priority'>
>;

/** Colors and sizes are supplied by the shared design system at the app boundary. */
export interface NextVisitQuestionsTheme {
  readonly colors: {
    readonly canvas: string;
    readonly surface: string;
    readonly surfaceSubtle: string;
    readonly text: string;
    readonly textMuted: string;
    readonly border: string;
    readonly accent: string;
    readonly onAccent: string;
    readonly accentSubtle: string;
    readonly accentText: string;
    readonly warning: string;
    readonly warningSurface: string;
    readonly success: string;
    readonly danger: string;
    readonly dangerSurface: string;
  };
  readonly tokens: {
    readonly spacing: {
      readonly xs: number;
      readonly sm: number;
      readonly md: number;
      readonly lg: number;
      readonly xl: number;
      readonly xxl: number;
    };
    readonly radii: { readonly control: number; readonly card: number };
    readonly typography: {
      readonly sizes: {
        readonly caption: number;
        readonly body: number;
        readonly heading: number;
        readonly title: number;
      };
      readonly weights: {
        readonly regular: NonNullable<TextStyle['fontWeight']>;
        readonly medium: NonNullable<TextStyle['fontWeight']>;
        readonly semibold: NonNullable<TextStyle['fontWeight']>;
        readonly bold: NonNullable<TextStyle['fontWeight']>;
      };
    };
    readonly minTouchTarget: number;
  };
}

export type AppointmentViewState =
  | { readonly status: 'loading' }
  | { readonly status: 'empty' }
  | { readonly status: 'error'; readonly message?: string }
  | { readonly status: 'ready'; readonly appointment: Appointment };

export type ProviderViewState =
  | { readonly status: 'loading'; readonly selection: null }
  | { readonly status: 'unselected'; readonly selection: null }
  | {
      readonly status: 'error';
      readonly selection: null;
      readonly message?: string;
    }
  | {
      readonly status: 'available';
      readonly selection: ProviderSelection;
      readonly displayName: string;
      readonly privacyBoundary: 'on-device' | 'selected-context-remote';
    }
  | {
      readonly status: 'unavailable';
      readonly selection: ProviderSelection;
      readonly displayName: string;
      readonly privacyBoundary: 'on-device' | 'selected-context-remote';
      readonly message: string;
    };

/** Binds restored questions and their warnings to the visit that owns the review. */
export interface SavedQuestionsSnapshot<
  TReference extends NextVisitEvidenceReference,
> {
  readonly appointmentId: string;
  readonly questions: readonly NextVisitQuestion<TReference>[];
  readonly caveats: readonly EvidenceCaveat[];
  /** Saved app-written photo and meal lines, shown as saved. */
  readonly localNotices?: readonly string[];
}

/** Ready state separates persisted caveats from a notice about missing restoration data. */
export type SavedQuestionsState<TReference extends NextVisitEvidenceReference> =
  | { readonly status: 'loading'; readonly questions: readonly [] }
  | ({
      readonly status: 'ready';
      /** Explains missing persisted warnings without presenting them as new visit evidence. */
      readonly restorationNotice?: string;
      readonly restorationWarning?: boolean;
    } & SavedQuestionsSnapshot<TReference>)
  | {
      readonly status: 'error';
      /** Keeps a failed lookup attached to the visit whose saved list failed. */
      readonly appointmentId: string;
      readonly questions: readonly [];
      readonly message?: string;
      /** Safe reason code for retry or source-revalidation guidance. */
      readonly failureReason?: SavedQuestionReadFailureReason;
    };

export type EvidenceCaveat = import('@orot/domain').VisitQuestionCaveat;

/** A live generation owns these candidate IDs and caveats; history cannot synthesize them. */
export interface VisitQuestionGenerationMetadata {
  readonly questionIds: readonly string[];
  readonly caveats: readonly EvidenceCaveat[];
  /** App-written Conversation photo and meal lines of this generation. */
  readonly localNotices?: readonly string[];
  /** Candidates that the person reworded before this save. */
  readonly editedIds?: readonly string[];
}

export type QuestionGenerationPhase =
  'idle' | 'generating' | 'reviewing' | 'saving' | 'saved' | 'error';

export type GenerationOutcome<TReference extends NextVisitEvidenceReference> =
  | {
      readonly status: 'ready';
      readonly questions: readonly NextVisitQuestion<TReference>[];
      readonly caveats: readonly EvidenceCaveat[];
      /** App-written lines about photos or meals this run could not use. */
      readonly localNotices?: readonly string[];
    }
  | {
      readonly status:
        | 'no_evidence'
        | 'needs_clarification'
        | 'provider_unavailable'
        | 'rejected_output'
        | 'consent_required'
        | 'unavailable'
        | 'budget_exceeded';
      readonly providerErrorCode?: import('@orot/model-runtime').ProviderErrorCode;
      /** The run ended because no record could be read, not because of its answer. */
      readonly recordsUnread?: true;
      /** Something that the request read was deleted before the consent. */
      readonly readRecordDeleted?: true;
      readonly message: string;
      readonly caveats?: readonly EvidenceCaveat[];
    }
  | { readonly status: 'cancelled' };

export interface SaveReviewedQuestionsResult<
  TReference extends NextVisitEvidenceReference,
> {
  readonly questions: readonly NextVisitQuestion<TReference>[];
  readonly caveats: readonly EvidenceCaveat[];
  readonly localNotices?: readonly string[];
  /** New questions that were not saved; the others in this result were. */
  readonly refused?: readonly RefusedVisitQuestion[];
  readonly memoryStatus: 'saved' | 'retry_required';
}

/** Leave-guard state for the owning app route; revision is scoped to one mounted screen instance. */
export interface NextVisitQuestionsRouteState {
  readonly hasUnsavedChanges: boolean;
  readonly isSaving: boolean;
  /** Route unmount aborts generation, so shared navigation asks before interrupting it. */
  readonly isGenerating: boolean;
  /** Increases when this screen commits an appointment or review-state change. */
  readonly revision: number;
}

export interface NextVisitQuestionsScreenProps<
  TReference extends NextVisitEvidenceReference,
> {
  readonly theme: NextVisitQuestionsTheme;
  readonly appointment: AppointmentViewState;
  readonly provider: ProviderViewState;
  readonly savedQuestions: SavedQuestionsState<TReference>;
  readonly onOpenProviderSelection: () => void;
  readonly onRefreshAppointment: () => void;
  readonly onRetrySavedQuestions: () => void;
  readonly onGenerate: (
    appointment: Appointment,
    selection: ProviderSelection,
    signal: AbortSignal,
    observer?: AiWorkflowObserver,
  ) => Promise<GenerationOutcome<TReference>>;
  /** Display caveats remain separate from verified live-generation provenance persisted on new questions. */
  readonly onSaveReviewedQuestions: (
    appointment: Appointment,
    questions: readonly NextVisitQuestion<TReference>[],
    caveats: readonly EvidenceCaveat[],
    expectedSavedQuestions: readonly {
      readonly id: string;
      readonly revision: string;
    }[],
    generationMetadata?: VisitQuestionGenerationMetadata,
  ) => Promise<SaveReviewedQuestionsResult<TReference>>;
  readonly onOpenSource?: (reference: TReference) => void;
  /** Publishes committed draft state so the route can guard back navigation. */
  readonly onRouteStateChange?: (state: NextVisitQuestionsRouteState) => void;
}
