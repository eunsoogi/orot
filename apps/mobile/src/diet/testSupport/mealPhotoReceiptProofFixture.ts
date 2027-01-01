import type { SqlDatabase, SqlValue } from '@orot/storage';
import { screen, waitFor } from '@testing-library/react-native';
import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
import { openModelSettings, saveModels } from './modelSettingsPage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import {
  createInferenceConsentStorage,
  inferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';

type ReceiptFault =
  | 'none'
  | 'unconfirmed'
  | 'post-commit'
  | 'post-commit-unconfirmed'
  | 'unreadable'
  | 'present'
  | 'first-insert';

/** Use the existing native-shaped host adapter for actual SQLite receipts.
 * Fault controls model a lost reply, retired owner or failed absence proof. */
export function installMealPhotoReceiptProofFixture(database: SqlDatabase) {
  const control: { fault: ReceiptFault; currentOwner: boolean } = {
    fault: 'none',
    currentOwner: true,
  };
  const native = settledTestConnection(database);
  // The existing native-shaped adapter emits actual host commit/rollback. The
  // private controls change only receipt delivery or the independent proof read.
  const settle: NativeSettledTransaction = async (work, observe) => {
    let inserted: readonly SqlValue[] | undefined;
    let committed = false;
    try {
      await native.transactionWithSettlement!(
        tx =>
          work({
            ...tx,
            async execute(query, bindings) {
              if (
                query.startsWith(
                  'INSERT OR IGNORE INTO inference_consent_receipts',
                )
              )
                inserted = bindings;
              if (
                control.fault === 'unreadable' &&
                query.includes('WHERE digest IN')
              )
                throw new Error('Synthetic proof read unavailable');
              return tx.execute(query, bindings);
            },
          }),
        result => {
          committed = result === 'committed';
          if (
            control.fault === 'post-commit-unconfirmed' &&
            committed &&
            inserted
          )
            return;
          observe(
            control.fault === 'unconfirmed' && inserted
              ? 'unconfirmed'
              : result,
          );
        },
      );
    } catch (error) {
      if (
        (control.fault === 'present' || control.fault === 'first-insert') &&
        inserted
      ) {
        await database.execute('DROP TRIGGER report_refuse_receipt');
        if (control.fault === 'present')
          await database.execute(
            'INSERT INTO inference_consent_receipts (digest) VALUES (?)',
            [...inserted],
          );
        control.fault = 'none';
      }
      throw error;
    }
    if (
      (control.fault === 'post-commit' ||
        control.fault === 'post-commit-unconfirmed') &&
      committed &&
      inserted
    )
      throw new Error('Synthetic late commit rejection');
  };
  const guarded = guardedNativeDatabase(native, undefined, settle);
  const storage = createInferenceConsentStorage(
    guarded,
    owner => control.currentOwner && owner === guarded,
  );
  jest.mocked(inferenceConsentReceipts.has).mockImplementation(storage.has);
  jest.mocked(inferenceConsentReceipts.save).mockImplementation(storage.save);
  jest.mocked(inferenceConsentReceipts.clear).mockImplementation(storage.clear);
  jest.mocked(inferenceConsentReceipts.any).mockImplementation(storage.any);
  return {
    control,
    async refuseReceiptAfter(kept: number) {
      await database.execute(
        `CREATE TRIGGER report_refuse_receipt BEFORE INSERT ON inference_consent_receipts
          WHEN (SELECT COUNT(*) FROM inference_consent_receipts) >= ${kept}
          BEGIN SELECT RAISE(ABORT, 'synthetic disk full'); END`,
      );
    },
    acceptReceipts: () =>
      database.execute('DROP TRIGGER IF EXISTS report_refuse_receipt'),
    afterFailedSave(action: () => unknown) {
      const save = jest.mocked(inferenceConsentReceipts.save);
      const actualSave = save.getMockImplementation()!;
      save.mockImplementationOnce(async (...args) => {
        try {
          await actualSave(...args);
        } catch (error) {
          await action();
          throw error;
        }
      });
    },
  };
}

/** Inspect the actual newly mounted Settings page, not the earlier saved UI state. */
export async function expectReopenedMealPhotoChoice(
  kind: 'menu' | 'diet',
  previous: ProviderSelectionOption,
  next: ProviderSelectionOption,
) {
  const reopened = await openModelSettings([previous, next]);
  await waitFor(() =>
    expect(
      systemChoices(kind + '-feature-model-model').find(
        c => c.label === next.displayName,
      ),
    ).toMatchObject({ checked: true }),
  );
  await reopened.unmount();
}

/** The same physical grant can have either an exact receipt or a lost receipt. */
export async function expectPhotoModelPostCommitFeedback(
  mode: 'post-commit' | 'post-commit-unconfirmed',
  generic: string,
) {
  const known = mode === 'post-commit';
  if (known) {
    await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  } else expect(await screen.findByRole('alert')).toHaveTextContent(generic);
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: known,
  });
}
