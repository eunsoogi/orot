import type { SqlDatabase, SqlResult, SqlTransaction } from '@orot/storage';
import type { NativeSettledTransaction } from './nativeTransactionSettlement';

export type Settlement = 'committed' | 'rolled_back' | 'unconfirmed';
export type EncryptedCopyTarget = {
  directory: string;
  name: string;
  key: string;
};
export type CopyEncryptedTo = (target: EncryptedCopyTarget) => Promise<void>;
export type NativeSettlement = { outcome: Settlement; controlCode: number };

/** App-owned public SQLite C API adapter. These members are installed by the
 * exact native JSI owner, not looked up through JS or another connection. */
export interface NativeSqlCipherTransaction {
  execute: SqlTransaction['execute'];
  finish(commit: boolean): Promise<NativeSettlement>;
  finishSync(commit: boolean): NativeSettlement;
  release(): void;
}

export interface NativeSqlCipherFacade {
  execute: SqlDatabase['execute'];
  executeSync(...parameters: Parameters<SqlDatabase['execute']>): SqlResult;
  beginOwnedTransaction(): Promise<NativeSqlCipherTransaction | null>;
  selectOwnedTransactions(): void;
  closeOwnedPhysical(): Promise<void>;
  interrupt(): void;
  deleteSynthetic?(): Promise<void>;
  copyEncryptedTo?: CopyEncryptedTo;
}

export interface OfficialDatabase extends SqlDatabase {
  executeSync: NativeSqlCipherFacade['executeSync'];
  transactionWithSettlement: NativeSettledTransaction;
  selectOwnedTransactions: NativeSqlCipherFacade['selectOwnedTransactions'];
  closeOwnedPhysical: NativeSqlCipherFacade['closeOwnedPhysical'];
  closeAsync(): Promise<void>;
  interrupt: NativeSqlCipherFacade['interrupt'];
  deleteSynthetic?: () => Promise<void>;
  copyEncryptedTo?: CopyEncryptedTo;
}

/** This receipt is supplied by the exact native connection's settlement.
 * Callers may retry only when that receipt proves rollback and the precise
 * SQLite result they originally handled. */
export class NativeTransactionControlError extends Error {
  constructor(readonly receipt: NativeSettlement) {
    super(
      `Native database transaction control failed (${receipt.controlCode})`,
    );
    this.name = 'NativeTransactionControlError';
  }
}

function settlementError(result?: NativeSettlement) {
  return result
    ? new NativeTransactionControlError(result)
    : new Error('Native database transaction ownership is unconfirmed.');
}

/** Preserve the original per-connection transaction scheduling and native
 * settlement witness. No SQL or transaction outcome is guessed in JS. */
export function officialDatabaseFacade(
  raw: NativeSqlCipherFacade,
): OfficialDatabase {
  let preceding: Promise<void> = Promise.resolve();
  const transactionWithSettlement: NativeSettledTransaction = (
    operation,
    observe,
  ) => {
    const run = async () => {
      let native: NativeSqlCipherTransaction | null = null;
      let result: NativeSettlement | undefined;
      try {
        native = await raw.beginOwnedTransaction();
        if (!native) throw settlementError();
        const transaction = native;
        const finishSync = (commit: boolean): SqlResult => {
          if (result) throw settlementError();
          result = transaction.finishSync(commit);
          if (result.controlCode !== 0 || result.outcome === 'unconfirmed')
            throw settlementError(result);
          return { rows: [], rowsAffected: 0 };
        };
        await operation({
          execute: (query, params) => transaction.execute(query, params),
          commit: () => finishSync(true),
          rollback: () => finishSync(false),
        });
        result ??= await transaction.finish(true);
        if (result.controlCode !== 0 || result.outcome === 'unconfirmed')
          throw settlementError(result);
      } catch (error) {
        if (native && !result) {
          try {
            result = await native.finish(false);
          } catch {
            // Preserve the operation's actual error and unconfirmed retirement.
          }
        }
        throw error;
      } finally {
        try {
          observe(result?.outcome ?? 'unconfirmed');
        } catch {
          // Existing observer contract: it cannot replace native settlement.
        } finally {
          native?.release();
        }
      }
    };
    const attempt = preceding.then(run);
    preceding = attempt.then(
      () => undefined,
      () => undefined,
    );
    return attempt;
  };
  return {
    execute: (...args) => raw.execute(...args),
    executeSync: (...args) => raw.executeSync(...args),
    transaction: operation =>
      transactionWithSettlement(operation, () => undefined),
    transactionWithSettlement,
    selectOwnedTransactions: () => raw.selectOwnedTransactions(),
    closeOwnedPhysical: () => raw.closeOwnedPhysical(),
    closeAsync: () => raw.closeOwnedPhysical(),
    interrupt: () => raw.interrupt(),
    ...(raw.deleteSynthetic
      ? { deleteSynthetic: () => raw.deleteSynthetic!() }
      : {}),
    ...(raw.copyEncryptedTo
      ? { copyEncryptedTo: target => raw.copyEncryptedTo!(target) }
      : {}),
  };
}
