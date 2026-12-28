import type {
  EvidenceCaveat,
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionUpdate,
  NextVisitQuestionsRouteState,
  NextVisitQuestionsScreenProps,
  QuestionGenerationPhase,
  SavedQuestionsSnapshot,
} from './types';

/** State and actions exposed to the focused next-visit screen. */
export interface NextVisitQuestionsController<
  TReference extends NextVisitEvidenceReference,
> {
  readonly phase: QuestionGenerationPhase;
  readonly draftQuestions: readonly NextVisitQuestion<TReference>[];
  readonly savedOverride: SavedQuestionsSnapshot<TReference> | null;
  readonly caveats: readonly EvidenceCaveat[];
  /** App-written Conversation photo and meal lines, shown beside caveats. */
  readonly localNotices: readonly string[];
  readonly generationMessage: string | null;
  readonly generationActivity: string | null;
  readonly generationPreview: string;
  readonly saveMessage: string | null;
  readonly sourceReference: TReference | null;
  readonly isReviewValid: boolean;
  /** Lines under each draft question, in the order of the draft. */
  readonly questionProblems: readonly (readonly string[])[];
  /** Saving waits until the person fixes a marked question. */
  readonly fixBeforeSave: boolean;
  readonly hasUnsavedChanges: NextVisitQuestionsRouteState['hasUnsavedChanges'];
  generate(): Promise<void>;
  cancelGeneration(): void;
  startReview(
    questions: readonly NextVisitQuestion<TReference>[],
    caveats?: readonly EvidenceCaveat[],
    localNotices?: readonly string[],
  ): void;
  cancelReview(): void;
  updateQuestion(
    index: number,
    update: NextVisitQuestionUpdate<TReference>,
  ): void;
  moveQuestion(index: number, offset: -1 | 1): void;
  removeQuestion(index: number): void;
  readonly sheet?: import('react').ReactNode;
  save(): Promise<void>;
  openSource(reference: TReference): void;
  closeSource(): void;
}

/** Excludes screen-only state so the controller depends on interaction inputs only. */
export type NextVisitQuestionsControllerInputs<
  TReference extends NextVisitEvidenceReference,
> = Pick<
  NextVisitQuestionsScreenProps<TReference>,
  | 'appointment'
  | 'provider'
  | 'savedQuestions'
  | 'onGenerate'
  | 'onSaveReviewedQuestions'
>;
