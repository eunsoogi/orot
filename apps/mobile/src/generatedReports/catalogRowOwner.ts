import type { SqlDatabase } from '@orot/storage';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportRow,
} from './types';

const owners = new WeakMap<object, () => boolean>();
type DailySourceProtection = NonNullable<
  ReturnType<
    typeof import('../encounterReview/localEncounterProtection').bindLocalProtectedDataGeneration
  >
>;
type DailySourceHandoff = {
  readonly confirm: DailySourceProtection;
  readonly turnId: string;
  readonly createdAt: string;
  readonly identityKey: string;
  readonly runId: string;
  readonly revision: number;
  readonly ordinal: number;
};
const dailySourceProtections = new WeakMap<object, DailySourceHandoff>();

/** The original protected gesture's native generation crosses the child
 * handoff only in memory, never as saved report metadata or a route parameter. */
export function bindDailySourceProtection(
  selection: GeneratedReportCitationSelection,
  confirm: DailySourceProtection,
) {
  const { target, ordinal } = selection;
  if (!('savedDailyReport' in target)) return;
  const { identity, runId, revision } = target.savedDailyReport;
  dailySourceProtections.set(selection, {
    confirm,
    turnId: target.turnId,
    createdAt: target.createdAt,
    identityKey: identity.key,
    runId,
    revision,
    ordinal,
  });
}
export function dailySourceProtection(
  selection: GeneratedReportCitationSelection,
) {
  const proof = dailySourceProtections.get(selection);
  const { target, ordinal } = selection;
  if (!proof || !('savedDailyReport' in target)) return;
  const { identity, runId, revision } = target.savedDailyReport;
  return proof.turnId === target.turnId &&
    proof.createdAt === target.createdAt &&
    proof.identityKey === identity.key &&
    proof.runId === runId &&
    proof.revision === revision &&
    proof.ordinal === ordinal
    ? proof.confirm
    : undefined;
}
const recentSummaryStamps = new WeakMap<object, string>();
type SelectedRecentSummary = Readonly<{
  database: SqlDatabase;
  // A selected display may retry a failed read; the default remains a
  // fail-closed authority preflight for taps or mutations.
  verify: (current: () => boolean, purpose?: 'display') => Promise<boolean>;
}>;
const selectedRecentSummaries = new WeakMap<object, SelectedRecentSummary>();
const renewedRecordsReads = new WeakSet<SelectedRecentSummary>();
const fullRecordsDailyTaps = new WeakMap<object, SqlDatabase>();

/** A recent read can carry a positive original revision, not authority to delete. */
export function rememberRecentSummaryStamp<Row extends GeneratedReportRow>(
  feed: boolean,
  value: unknown,
  row: Row,
): Row {
  if (feed && row.origin === 'summary' && typeof value === 'string') {
    let stamp: unknown;
    try {
      stamp = JSON.parse(value);
    } catch {
      return row;
    }
    const positive = (n: unknown) =>
      typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
    const valid =
      row.kind === 'daily_report'
        ? Array.isArray(stamp) &&
          stamp.length === 3 &&
          positive(stamp[0]) &&
          typeof stamp[1] === 'string' &&
          stamp[1].length > 0 &&
          positive(stamp[2])
        : positive(stamp);
    if (valid) recentSummaryStamps.set(row, value);
  }
  return row;
}

export function rememberRecentVisitStamp(
  row: GeneratedReportRow,
  stamp: string,
) {
  if (row.origin === 'visit' && row.kind === 'visit_questions')
    recentSummaryStamps.set(row, stamp);
}

export const recentSummaryStamp = (row: object) => recentSummaryStamps.get(row);
export const selectedRecentSummary = (row: object) =>
  selectedRecentSummaries.get(row);
export function bindSelectedRecentSummary(
  row: object,
  proof: SelectedRecentSummary,
) {
  selectedRecentSummaries.set(row, proof);
}

/** A full Records renewal uses the shared read fence, but is not a Recent tap.
 * Keep that provenance on the issued proof, not a copyable route flag. */
export function bindRenewedRecordsRead(
  row: GeneratedReportRow,
  proof: SelectedRecentSummary,
) {
  const original = { database: proof.database, verify: proof.verify };
  renewedRecordsReads.add(original);
  bindSelectedRecentSummary(row, original);
}

export function isRenewedRecordsRead(
  proof: SelectedRecentSummary,
  database: SqlDatabase,
) {
  return proof.database === database && renewedRecordsReads.has(proof);
}

/** The database owner a catalog row was listed from. A detail opened from
 * the row is bound to it from its first read, so a database replaced between
 * the tap and the first detail reader retires the selection instead of
 * opening another database's report with the same ID. In memory only. */
export function bindCatalogRowOwner(row: object, owner: () => boolean) {
  owners.set(row, owner);
}

export function catalogRowOwner(row: object) {
  return owners.get(row);
}

/** An actual full Records tap can authorize display-only Daily history. */
export function bindFullRecordsDailyTap(
  row: GeneratedReportRow,
  database: SqlDatabase,
) {
  if (
    row.origin === 'summary' &&
    row.kind === 'daily_report' &&
    !row.unavailable &&
    catalogRowOwner(row)?.() === true
  )
    fullRecordsDailyTaps.set(row, database);
}

export const fullRecordsDailyTap = (row: object) =>
  fullRecordsDailyTaps.get(row);

/** Keep the binding when a route copies a row's or a citation's fields. */
export function carryCatalogRowOwner<
  Row extends GeneratedReportRow | GeneratedReportCitationSelection,
>(from: GeneratedReportRow | GeneratedReportCitationSelection, to: Row) {
  const owner = owners.get(from);
  if (owner) owners.set(to, owner);
  const protection = dailySourceProtections.get(from);
  if (protection) dailySourceProtections.set(to, protection);
  const proof = selectedRecentSummaries.get(from);
  if (proof) selectedRecentSummaries.set(to, proof);
  const daily = fullRecordsDailyTaps.get(from);
  if (daily) fullRecordsDailyTaps.set(to, daily);
  return to;
}

type RecentRemovalSelection = Readonly<{
  version: string;
  visitStamp?: string;
  confirmNative: () => Promise<boolean>;
  bindGesture?: () => (() => Promise<boolean>) | null;
}>;
const recentRemovalSelections = new WeakMap<object, RecentRemovalSelection>();

/** Only a separately queried, exact catalog deletion row may register a Recent offer. */
export function bindRecentRemovalSelection(
  row: object,
  selection: RecentRemovalSelection,
) {
  recentRemovalSelections.set(row, selection);
}

export const recentRemovalSelection = (row: object) =>
  recentRemovalSelections.get(row);

const deletionSelections = new WeakSet<GeneratedReportRow>();

/** The actual catalog route or a separately certified Recent catalog match may
 * transfer deletion selection. A Recent read witness alone is not sufficient. */
export function bindCatalogDeletionSelection(row: GeneratedReportRow) {
  if (catalogRowOwner(row)?.() === true) deletionSelections.add(row);
}

export function isCatalogDeletionSelection(row: GeneratedReportRow) {
  return deletionSelections.has(row);
}
