import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
/** Metadata never contains generated prose, questions, source IDs or model context. */
export type GeneratedReportKind =
  | 'possibilities'
  | 'health_pattern'
  | 'health_summary'
  | 'daily_report'
  | 'visit_questions';
export interface GeneratedReportRow {
  readonly key: string;
  readonly id: string;
  readonly origin: 'summary' | 'conversation' | 'visit';
  readonly kind: GeneratedReportKind | 'unavailable_summary';
  readonly createdAt: string;
  readonly unavailable: boolean;
  /** Protected catalog revision only; never contains generated or source text. */
  readonly removalVersion?: string;
}
/** Display projection of an admitted saved question, with no evidence or edit capabilities. */
export interface GeneratedVisitQuestion {
  readonly id: string;
  readonly questionText: string;
  readonly rationale: string;
  readonly priority: 'routine' | 'important';
  readonly sourceLinks?: readonly SavedVisitSourceTarget[];
}
export interface GeneratedReportDetail {
  /** Exact saved report date, independent of whether the report has a source link. */
  readonly savedReportCreatedAt?: string;
  readonly healthPattern?: import('../storage/savedHealthPattern').SavedHealthPattern;
  readonly visitQuestions?: readonly GeneratedVisitQuestion[];
  /** Caveats and notices stored with the saved questions; display text only. */
  readonly visitQuestionNotes?: import('../nextVisitQuestions/storedQuestionNotes').StoredQuestionNotes;
  readonly analysis?: import('../diseaseHypotheses/types').DiseaseHypothesisAnalysis;
  /** Only from the exact validated standalone Daily Report; not an archive link target. */
  /** Exact saved day, for relative display labels only. */
  readonly dailyReportIdentity?: import('@orot/domain').DailyReportIdentity;
  readonly dailyReport?: import('../ragConversation/conversationReportTemplate').ConversationReport;
  /** Saved display metadata only; confers no source opening or read authority. */
  readonly savedDailySources?: import('./SavedDailyReportBody').SavedDailySources;
  /** Exact active saved Daily selection; source authority is separately bound by the reader and route. */
  readonly savedDailySource?: SavedDailySource;
  /** Parsed only from a complete, currently validated Conversation possibility artifact. */
  readonly conversationPossibility?: NonNullable<
    ReturnType<
      typeof import('../ragConversation/conversationReportTemplate').parsePossibilityConversationReport
    >
  >;
  /** Display-only count of a bookmarked possibility's distinct stored citations. */
  readonly possibilityEvidenceCount?: number;
  /** Scoped typed original only; never returned in list metadata or persisted. */
  readonly possibilityOriginalCurrent?: () => boolean;
  readonly archivedPossibilityPhotos?: import('../diseaseHypotheses/PossibilityPhotoSourceControls').Display;
  /** Existing complete Possibility narrative only; conveys no source authority. */
  readonly savedPossibilityNarrative?: true;
  readonly paragraphs: readonly string[];
  readonly warning?: string;
  /** Current imported documents a saved report does not reflect, with the reason; shown below the report. */
  readonly documentNotices?: readonly string[];
  /** Distinct positive page coverage from an admitted saved Possibility artifact only. */
  readonly documentPartialPageNotices?: readonly string[];
  readonly conversationSources?: {
    readonly target: GeneratedReportSourceTarget;
    /** The app owns this report-level label; no claim links or new read authority. */
    readonly consulted?: boolean;
    readonly citations: readonly import('../ragConversation/savedArchivedCitations').SavedArchivedCitation[];
  };
  /** Bound only to the exact rendered committed standalone possibility snapshot. */
  readonly bookmarkOriginal?: (
    current: () => boolean,
    onNewCommit?: () => void,
  ) => Promise<boolean>;
  /** Exact selected original receipt, retained with the displayed body. */
  readonly bookmarkStored?: {
    readonly getSnapshot: () => boolean;
    readonly subscribe: (onChange: () => void) => () => void;
  };
}
export type SavedDailySourceTarget = Readonly<{
  turnId: string;
  createdAt: string;
  savedDailyReport: Readonly<{
    identity: import('@orot/domain').DailyReportIdentity;
    runId: string;
    revision: number;
  }>;
}>;
export interface SavedDailySource {
  readonly target: SavedDailySourceTarget;
  readonly availability: import('../aiFeatures/integration/dailyReportSourceAvailability').DailyReportSourceAvailability;
  readonly resolve?: NonNullable<
    import('../aiFeatures/integration/featureServices').AiFeatureServices['dailyReportSources']
  >;
  readonly claim?: (
    reference: import('@orot/agent-runtime').EvidenceReference,
    target: SavedDailySourceTarget,
  ) => GeneratedReportCitationSelection | undefined;
  readonly open?: (selection: GeneratedReportCitationSelection) => void;
  readonly actionCurrent?: () => boolean;
  readonly presentationCurrent?: () => boolean;
  readonly retire?: () => void;
}
export type StandaloneSummarySourceTarget = Readonly<{
  turnId: string;
  createdAt: string;
  standaloneSummaryRevision: string;
}>;
export type GeneratedReportSourceTarget =
  | import('../ragConversation/useArchivedCitationOpen').ArchivedCitationTarget
  | StandaloneSummarySourceTarget;
/** Only the existing archive selector's exact protected identity crosses the native stack. */
export type SavedVisitSourceTarget = Readonly<{
  turnId: string;
  createdAt: string;
  visitQuestion: {
    readonly id: string;
    readonly revision: string;
    readonly version: string;
  } & (
    | { readonly spanId: string }
    | { readonly savedPeriod: Readonly<{ id: string; revision: string }> }
    | {
        readonly savedConversation: Readonly<{
          kind: 'meal_record';
          id: string;
          revision: string;
        }>;
      }
  );
}>;
export interface GeneratedReportCitationSelection {
  readonly target:
    | GeneratedReportSourceTarget
    | SavedVisitSourceTarget
    | SavedDailySourceTarget;
  readonly ordinal: number;
}
export interface GeneratedReportReader {
  readonly catalogOwnerCurrent?: () => boolean;
  /** Optional for reader-only previews, which must never mint source actions. */
  readonly archivedSources?: ReturnType<
    typeof import('../aiFeatures/integration/archivedCitationService').createArchivedCitationService
  >;
  readonly savedVisitSource?: ReturnType<
    typeof import('./savedVisitRecordsSource').createSavedVisitRecordsSource
  >;
  readonly savedDailySource?: ReturnType<
    typeof import('./savedDailyRecordsSource').createSavedDailyRecordsSource
  >;
  readonly standaloneSummarySources?: ReturnType<
    typeof import('./standaloneSummarySources').createStandaloneSummarySources
  >;
  readonly prepareCatalogRemoval?: (
    row: GeneratedReportRow,
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<
    | (((
        choice?: import('../storage/visitQuestionCopies').CopyChoice,
      ) => Promise<boolean>) & {
        notice?: import('../storage/visitQuestionCopies').QuestionCopies;
      })
    | undefined
  >;
  list(
    before?: {
      createdAt: string;
      key: string;
    },
    current?: () => boolean,
  ): Promise<readonly GeneratedReportRow[]>;
  read(
    row: GeneratedReportRow,
    signal: AbortSignal,
    onHistoricalProtectionLost?: () => void,
    parkSettledBody?: () => boolean,
    retainedDisplay?: boolean,
  ): Promise<GeneratedReportDetail | null>;
}

export interface BookmarkedGeneratedReportReader extends GeneratedReportReader {
  readBookmarkedDiseasePossibilities(
    id: string,
    current: () => boolean,
  ): Promise<GeneratedReportDetail | null>;
}

export interface GeneratedReportDetailDestinationProps {
  readonly row: GeneratedReportRow;
  readonly active: boolean;
  readonly onDeleted?: () => Promise<boolean>;
  readonly ownership?: NavigationRouteOwnership;
  readonly openReportSource?: (
    selection: GeneratedReportCitationSelection,
  ) => boolean;
}
