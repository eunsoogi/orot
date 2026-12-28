import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

export const MANUAL_HISTORY_KINDS = [
  'diagnosis_history',
  'procedure',
  'medication_context',
  'note',
] as const;

export type ManualHistoryKind = (typeof MANUAL_HISTORY_KINDS)[number];

export type ManualHistoryDate =
  { status: 'known'; date: string } | { status: 'unknown' };

export interface ManualHistoryScreenRecord {
  id: string;
  kind: ManualHistoryKind;
  title: string;
  details: string;
  effectiveDate: ManualHistoryDate;
  recordedAt: string;
  provenance: { origin: 'user_reported' };
  reviewState: { status: 'unreviewed' | 'needs_review' | 'reviewed' };
  supersedesId?: string;
  correctionNote?: string;
}

export type ManualHistoryScreenDraft = Pick<
  ManualHistoryScreenRecord,
  'kind' | 'title' | 'details' | 'effectiveDate'
> & { correctionNote?: string };

export interface ManualHistoryScreenFormDraft {
  kind: ManualHistoryKind;
  title: string;
  details: string;
  effectiveDateText: string;
  dateUnknown: boolean;
  correctionNote: string;
}

export type ManualHistoryCorrectionCapture = (
  transaction: import('@orot/storage').SqlExecutor,
  successorId: string,
) => Promise<void>;

export type ManualHistorySelectedProof = (
  current: () => boolean,
) => Promise<boolean>;
export type ManualHistoryCorrectionAdmission = (
  transaction: import('@orot/storage').SqlExecutor,
) => Promise<boolean>;

export type ManualHistorySelectedCorrectionAdmission = (
  transaction: import('@orot/storage').SqlExecutor,
  selectedId: string,
  current: () => boolean,
) => Promise<boolean>;

export type ManualHistoryCorrectionReceiptCapture = (
  transaction: import('@orot/storage').SqlExecutor,
  successorId: string,
  current: () => boolean,
) => Promise<object | undefined>;

export interface ManualHistoryScreenRepository {
  list(): Promise<ManualHistoryScreenRecord[]>;
  create(input: ManualHistoryScreenDraft): Promise<ManualHistoryScreenRecord>;
  correct(
    id: string,
    input: ManualHistoryScreenDraft,
    captureInserted?: ManualHistoryCorrectionCapture,
    admitOriginal?: ManualHistoryCorrectionAdmission,
  ): Promise<ManualHistoryScreenRecord>;
  currentOwner?: () => boolean;
  history(
    id: string,
    selected?: () => boolean,
  ): Promise<ManualHistoryScreenRecord[]>;
  delete(id: string): Promise<boolean>;
}

export interface HistoryMemoryDetailProps {
  readonly record: ManualHistoryScreenRecord;
  /** AI cannot read this note any more; its detail says so. */
  readonly notReused?: boolean;
  readonly onChanged: (id: string, receipt?: object) => void;
  readonly captureCorrection?: ManualHistoryCorrectionReceiptCapture;
  readonly proveSelected?: ManualHistorySelectedProof;
  readonly admitCorrection?: ManualHistorySelectedCorrectionAdmission;
  readonly onDeleted: () => void;
  readonly isReadCurrent?: () => boolean;
  readonly readOwnership?: NavigationRouteOwnership;
  readonly blocked?: boolean;
  readonly openRepository?: () => Promise<ManualHistoryScreenRepository>;
}
