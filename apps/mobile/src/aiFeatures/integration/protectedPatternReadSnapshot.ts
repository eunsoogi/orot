import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  acquireIndependentReadEpoch,
  independentReadMutation,
} from '../../storage/protectedReadEpoch';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import type { Selection } from './selectedHealthPatternTypes';

export type ProtectedPatternOwner = {
  isCurrent(): boolean;
  protectedDataAvailable(): Promise<boolean>;
};

/** The existing canonical owner and its verified TEMP memory witness must
 * enter the read; no cold fallback and no new connection can replace either. */
export async function readProtectedPatternSnapshot<T>(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
  input: Selection,
  read: (tx: SqlExecutor, current: () => boolean) => Promise<T | undefined>,
) {
  const proof = acquireIndependentReadEpoch(database);
  if (!proof) return { status: 'denied' } as const;
  const owns = () =>
    !input.signal.aborted &&
    input.isCurrent() &&
    owner.isCurrent() &&
    proof.current();
  const available = async () =>
    owns() && (await owner.protectedDataAvailable()) && owns();
  try {
    if (!(await available())) return { status: 'denied' } as const;
    const epoch = independentReadMutation(database);
    if (epoch === undefined) return { status: 'denied' } as const;
    let admitted = false;
    let value: T | undefined;
    await database.transaction(async tx => {
      if (!owns() || !(await hasMemoryOnlyTempStore(tx)) || !owns()) return;
      admitted = true;
      value = await read(tx, owns);
    });
    if (!admitted || !(await available())) return { status: 'denied' } as const;
    if (value === undefined) return { status: 'non-comparable' } as const;
    const sourceCurrent = (signal: AbortSignal) =>
      !signal.aborted && owner.isCurrent();
    return {
      status: 'ready' as const,
      value,
      async reproveSourceOwner(signal: AbortSignal) {
        return (
          sourceCurrent(signal) &&
          (await owner.protectedDataAvailable()) &&
          sourceCurrent(signal)
        );
      },
      async reproveScope(signal: AbortSignal) {
        const current = () =>
          sourceCurrent(signal) && independentReadMutation(database) === epoch;
        return current() && (await owner.protectedDataAvailable()) && current();
      },
    };
  } catch {
    return { status: owns() ? 'failed' : 'denied' } as const;
  } finally {
    proof.dispose();
  }
}
