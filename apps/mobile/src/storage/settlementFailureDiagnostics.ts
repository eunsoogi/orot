import { NativeModules } from 'react-native';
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
    const sink = NativeModules.OrotProviderDiagnostics;
    if (sink?.enabled === true)
      sink.report('storage_settlement', stage, outcome);
  } catch {
    // Optional diagnostics never alter the owner's protection.
  }
}
