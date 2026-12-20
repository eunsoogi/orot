import { Alert, AppState } from 'react-native';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadLease';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import {
  bindCatalogRowOwner,
  bindFullRecordsDailyTap,
  bindRenewedRecordsRead,
  catalogRowOwner,
  selectedRecentSummary,
} from './catalogRowOwner';
import { matchesCatalogRevision } from './otherCatalogExclusions';
import {
  recentConversationTapRevision,
  verifyRecentConversationTapRevision,
} from './recentConversationTapRevision';
import type { GeneratedReportReader, GeneratedReportRow } from './types';

const databases = new WeakMap<object, SqlDatabase>();
export function rememberReportDatabase(target: object, database: SqlDatabase) {
  databases.set(target, database);
}

// Compare the in-memory identity only. A withdrawal can arrive under lock,
// when opening either database to resolve a shared ID is not allowed.
export function reportDatabaseOwner(row: GeneratedReportRow) {
  const database = selectedRecentSummary(row)?.database ?? databases.get(row);
  return database && protectedDatabaseOwnerIdentity(database);
}

export function reportOpenExpired() {
  Alert.alert(
    '저장한 자료를 열 수 없어요',
    '접근 권한이나 저장된 버전을 확인할 수 없어요. 잠금을 해제한 뒤 목록을 새로 열어 주세요.',
  );
}

// An expired callback may be replaced, never the database it represented.
export async function renewReportLease(
  database: SqlDatabase,
  current: () => boolean,
  confirm: () => Promise<boolean>,
  open: () => Promise<GeneratedReportReader>,
) {
  try {
    if (!current() || !(await confirm()) || !current()) return;
    const reader = await open();
    const isCurrent = reader.catalogOwnerCurrent;
    if (
      current() &&
      isCurrent &&
      isCurrent() &&
      databases.get(reader) === database
    )
      return { database, isCurrent };
  } catch {
    return;
  }
}

// A deletion version is optional and cannot stand in for the conversation
// snapshot. Both normal and renewed taps verify the listing's original stamp.
export async function verifyListedReport(
  database: SqlExecutor,
  row: GeneratedReportRow,
  current: () => boolean,
) {
  if (!current() || row.unavailable) return false;
  if (row.origin === 'conversation') {
    const revision = recentConversationTapRevision(row);
    if (
      !revision ||
      !(await verifyRecentConversationTapRevision(
        database,
        row,
        revision,
        current,
      )) ||
      !current()
    )
      return false;
    if (!row.removalVersion) return true;
  }
  return (
    Boolean(row.removalVersion) &&
    (await matchesCatalogRevision(database, row, undefined, current)) &&
    current()
  );
}

export async function tapCatalogRow(
  row: GeneratedReportRow,
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  push: (row: GeneratedReportRow) => boolean | void,
  abort: () => void,
  canAccess: () => boolean,
) {
  if (!current()) return;
  const database = databases.get(row);
  // A continuously licensed destination keeps the same listed owner; a
  // retained tap below must renew that exact owner before it may navigate.
  if (canAccess()) {
    if (database && catalogRowOwner(row)?.() === true)
      bindFullRecordsDailyTap(row, database);
    if (push(row) !== false) abort();
    return;
  }
  const active = () => current() && AppState.currentState === 'active';
  const confirm = bindLocalProtectedDataGeneration();
  const revision = recentConversationTapRevision(row);
  if (!active()) return;
  if (
    !database ||
    !confirm ||
    row.unavailable ||
    !(revision || row.removalVersion)
  )
    return reportOpenExpired();
  const lease = await renewReportLease(database, active, confirm, open);
  if (!active()) return;
  if (!lease) return reportOpenExpired();
  const verify = async (live: () => boolean) => {
    const owns = () => live() && lease.isCurrent();
    if (!owns() || !(await confirm()) || !owns()) return false;
    const matched = await verifyListedReport(database, row, owns);
    return matched && owns() && (await confirm()) && owns();
  };
  const valid = await verify(active).catch(() => false);
  if (!active()) return;
  if (!valid || !lease.isCurrent()) return reportOpenExpired();
  const selected = { ...row };
  bindCatalogRowOwner(selected, lease.isCurrent);
  bindRenewedRecordsRead(selected, { database, verify });
  bindFullRecordsDailyTap(selected, database);
  if (push(selected) !== false) abort();
}
