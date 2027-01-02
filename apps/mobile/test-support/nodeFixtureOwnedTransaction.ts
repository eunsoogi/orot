import type {
  NativeSqlCipherFacade,
  NativeSqlCipherTransaction,
} from '../src/storage/officialDatabaseFacade';

/** Test-only Node connection settlement; callers retain their own scheduling and physical close. */
export async function beginNodeFixtureOwnedTransaction(
  native: Pick<NativeSqlCipherFacade, 'execute' | 'executeSync'>,
  executeOwnedControl: NativeSqlCipherFacade['execute'] = native.execute,
): Promise<NativeSqlCipherTransaction> {
  await executeOwnedControl('BEGIN TRANSACTION;');
  return {
    execute: native.execute,
    async finish(commit) {
      await executeOwnedControl(commit ? 'COMMIT;' : 'ROLLBACK;');
      return { outcome: commit ? 'committed' : 'rolled_back', controlCode: 0 };
    },
    finishSync(commit) {
      native.executeSync(commit ? 'COMMIT;' : 'ROLLBACK;');
      return { outcome: commit ? 'committed' : 'rolled_back', controlCode: 0 };
    },
    release() {},
  };
}
