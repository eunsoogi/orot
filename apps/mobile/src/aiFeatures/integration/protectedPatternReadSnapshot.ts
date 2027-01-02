import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import type { Selection } from './selectedHealthPatternTypes';

export type ProtectedPatternOwner = {
  isCurrent(): boolean;
  protectedDataAvailable(): Promise<boolean>;
};

/** The existing canonical owner and its verified TEMP memory witness must
 * enter the read; no cold fallback and no new connection can replace either.
 * One transaction reads everything, so a save beside it changes nothing here. */
export async function readProtectedPatternSnapshot<T>(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
  input: Selection,
  read: (tx: SqlExecutor, current: () => boolean) => Promise<T | undefined>,
) {
  const owns = () =>
    !input.signal.aborted && input.isCurrent() && owner.isCurrent();
  const available = async () =>
    owns() && (await owner.protectedDataAvailable()) && owns();
  try {
    if (!(await available())) return { status: 'denied' } as const;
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
    };
  } catch {
    return { status: owns() ? 'failed' : 'denied' } as const;
  }
}
