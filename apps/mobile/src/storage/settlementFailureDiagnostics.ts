import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import type { ProtectedReadEpoch } from './protectedReadLease';

type SettlementBoundary =
  | 'writer_generic'
  | 'writer_healthkit'
  | 'writer_healthkit_records'
  | 'reader_close';

/** Mark an ambiguous owner, emitting only a closed failure label in opt-in runs. */
export function markSettlementFailure(
  owner: ProtectedReadEpoch,
  stage: SettlementBoundary,
  mixed = false,
) {
  const outcome =
    stage === 'writer_healthkit' && mixed
      ? 'mixed_write'
      : 'native_unconfirmed';
  owner.unsettledFailure = true;
  try {
    const sink = readProviderDiagnosticsBridge();
    if (sink !== undefined) sink.report('storage_settlement', stage, outcome);
  } catch {
    // Optional diagnostics never alter the owner's protection.
  }
}

/** #3150: a later write on the same connection that committed exactly, with
 * nothing else pending, dirty or still reading, proves SQLite is no longer in
 * the ambiguous state. Independent reads may admit again; until then every
 * At a Glance read failed until the app restarted. */
export function clearSettlementFailure(owner: ProtectedReadEpoch) {
  if (
    !owner.unsettledFailure ||
    owner.detached ||
    owner.pending !== 0 ||
    owner.dirtyTransactions !== 0 ||
    owner.physicalReaders?.size
  )
    return false;
  owner.unsettledFailure = false;
  try {
    const sink = readProviderDiagnosticsBridge();
    if (sink !== undefined)
      sink.report('storage_settlement', 'writer_generic', 'recovered');
  } catch {
    // Optional diagnostics never alter the owner's protection.
  }
  return true;
}
