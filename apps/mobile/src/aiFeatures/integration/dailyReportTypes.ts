import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { ReportCalendarReader } from './dailyReportSystemCalendar';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { EvidenceCandidateScope } from '../../healthEvidence/evidenceCandidateScope';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { createDailyReportStorage } from '../../storage/dailyReportStorage';
import type { SelectedAiResolution } from './provider';

/** Stage-level results stay closed and never carry provider, storage, or health-data text. */
export type DailyReportFailureCode =
  | 'cancelled'
  | 'timeout'
  | 'invalid_context'
  | 'day_changed'
  | 'not_today'
  | 'busy'
  | 'source_read_failed'
  | 'source_unavailable'
  | 'source_stale'
  | 'source_revision_changed'
  | 'source_unconfirmed_after_dispatch'
  | 'report_read_failed'
  | 'provider_unavailable'
  | 'provider_catalog_refresh_required'
  | 'provider_authentication'
  | 'provider_rate_limited'
  | 'provider_response_malformed'
  | 'provider_refused'
  | 'provider_output_length'
  | 'budget_exceeded'
  | 'consent_required'
  | 'overseas_transfer_unselected'
  | 'partial_stream'
  | 'malformed_output'
  | 'persistence_failed'
  | 'error';

export type DailyReportDeadlineStage =
  | 'workflow'
  | 'report_read'
  | 'source_read'
  | 'provider_selection'
  | 'consent'
  | 'provider'
  | 'validation'
  | 'save';

/** Keeps the failing stage and distinguishes timeout aborts from user cancellation. */
export interface DailyReportDeadlineContext {
  stage: DailyReportDeadlineStage;
  timedOut: boolean;
}

export interface DailyReportServiceInput {
  readonly database: SqlDatabase;
  /** Private continuation scoped to the production database and current day. */
  readonly openNativeDailyDocumentOwner?: DailyReportOpenNativeDocumentOwner;
  readonly calendarReader?: ReportCalendarReader;
  readonly consent: ExecutionConsentPort;
  readonly now: () => string;
  readonly createRunId: () => string;
  readonly resolveSelected?: (
    signal: AbortSignal,
    isCurrent: () => boolean,
  ) => Promise<SelectedAiResolution>;
  /** Positive, non-secret native selection ownership for concurrent preparation. */
  readonly captureSelectionCurrent?: () => (() => boolean) | undefined;
  readonly timeoutMs?: number | null;
  readonly isWarmDayCurrent?: (
    identity: import('@orot/domain').DailyReportIdentity,
  ) => boolean;
}

/** The end of a paused report's Continue. A refusal is not a stop by the person. */
export type DailyReportResume =
  | { readonly status: 'failed'; readonly code: DailyReportFailureCode }
  | {
      readonly status: 'resumed';
      readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
      /** Names the reason when the resumed report is refused later. */
      readonly refusal: () => Promise<DailyReportFailureCode>;
    };

/** Prepared dependencies shared by the lookup and generation stages. */
export type DailyReportRunInput = Omit<DailyReportServiceInput, 'database'> & {
  readonly links?: import('./dailyLinkSession').DailyLinkAccess;
  readonly pauseBeforeOpening?: (
    request: DailyReportServiceRequest,
    selected: Extract<SelectedAiResolution, { status: 'ready' }>,
    initial: import('../../healthEvidence/healthContext/dailyReportSnapshotResult').DailyReportSnapshotResult,
    calendar: import('../../healthEvidence/healthContext/dailyReportWindow').DailyReportCalendarWindow,
    runId: string,
    supplement?: import('./dailyReportSupplement').DailyReportSupplement,
  ) => Promise<true | DailyReportResume>;
  /** New-report Conversation images and meals, bound to their own stores. */
  readonly conversationSupplement?: import('./dailyReportSupplement').DailyReportSupplement;
  readonly data: LocalEvidenceData;
  readonly readScopedInitialSnapshot?: ReturnType<
    typeof import('../../healthEvidence/healthContext/dailyReportScopedSnapshot').createDailyScopedSnapshotOwner
  >['read'];
  /** DB-owned, generation-local proof refresh; custom readers remain strict. */
  readonly prepareSnapshotRefresh?: (
    ...args: Parameters<
      typeof import('./dailyReportSnapshotRefresh').createDailyReportSnapshotRefresh
    > extends [unknown, ...infer A]
      ? A
      : never
  ) => ReturnType<
    typeof import('./dailyReportSnapshotRefresh').createDailyReportSnapshotRefresh
  >;
  readonly storage: ReturnType<typeof createDailyReportStorage>;
  /** Told once about each report that was newly saved. It never rejects. */
  readonly onReportSaved?: (runId: string) => Promise<void>;
  readonly deadlineContext: DailyReportDeadlineContext;
  readonly stageRecovery?: ReturnType<
    typeof import('./dailyReportRecoveryBridge').createDailyReportRecoveryBridge
  >;
};

export interface DailyReportServiceRequest {
  /** Live conversation owner only; never persisted or reused by restored report lookups. */
  readonly observer?: import('../../ragConversation/service').RagConversationObserver;
  readonly timeZone: string;
  readonly scope: EvidenceCandidateScope;
  readonly mode:
    | { readonly kind: 'reuse_or_generate' }
    | { readonly kind: 'revise'; readonly expectedRunId: string | null };
  readonly signal: AbortSignal;
}

/** Failure subset emitted by report authorization, model dispatch and validation. */
export type DailyReportModelFailureCode = Extract<
  DailyReportFailureCode,
  | 'cancelled'
  | 'timeout'
  | 'consent_required'
  | 'provider_unavailable'
  | 'provider_catalog_refresh_required'
  | 'provider_rate_limited'
  | 'provider_refused'
  | 'provider_output_length'
  | 'budget_exceeded'
  | 'source_revision_changed'
  | 'source_read_failed'
  | 'partial_stream'
  | 'malformed_output'
>;

/** Internal port for an already-owned native Daily operation. The production
 * feature must not supply it before the signed protected native continuation
 * can positively bind the exact route and send an on-device-only request. */
export interface DailyReportNativeDocumentOwner {
  current(): boolean;
  /** Retained through persistence after the callback has closed. */
  sourceCurrent?(): boolean;
  retire(): void;
}
export type DailyReportOpenNativeDocumentOwner = (input: {
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly runId: string;
  readonly day: DailyReportCalendarWindow['identity'];
}) => DailyReportNativeDocumentOwner | undefined;
