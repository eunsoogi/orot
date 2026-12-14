import { act, renderHook, waitFor } from '@testing-library/react-native';
import { openConversationToolLoadStore } from '../../storage/testSupport/conversationToolLoadFixture';
import {
  readProtectedMedicationMonth,
  type HealthRecordsMedicationLoader,
} from '../healthRecordsMedicationLibrary';
import { useHealthRecordsMedicationSummary } from '../useHealthRecordsMedicationSummary';
import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';

jest.mock('@op-engineering/op-sqlite', () => ({}));

test.each(['retired', 'recoverable'] as const)(
  'a failed refresh hides only rows from a retired protected owner: %s',
  async variant => {
    const original = await openConversationToolLoadStore();
    const replacement = await openConversationToolLoadStore();
    let active = original.database;
    let reads = 0;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const current = (owner: typeof original.database) => active === owner;
    const load: HealthRecordsMedicationLoader = async request => {
      const accepted = await readProtectedMedicationMonth(
        request!,
        async () => {
          if (++reads > 1) {
            entered.resolve();
            await release.promise;
          }
          return original.database;
        },
        current,
      );
      if (reads > 1) throw new Error('Synthetic recoverable refresh failure');
      return accepted;
    };
    try {
      const effectiveAt = new Date(Date.now() - 60_000).toISOString();
      await original.records.put(
        'medication_definition',
        medicationDefinition('medication-1', effectiveAt),
      );
      await original.records.put('dose_event', {
        ...importedDoseEvent('previous-owned-dose', effectiveAt, 'taken'),
        ingestedAt: effectiveAt,
      });
      const view = await renderHook(() =>
        useHealthRecordsMedicationSummary(load),
      );
      try {
        await waitFor(() =>
          expect(view.result.current.data.monthlyTaken).toMatchObject({
            takenCount: 1,
          }),
        );
        await act(async () => {
          const pending = view.result.current.reload();
          await entered.promise;
          if (variant === 'retired') active = replacement.database;
          release.resolve();
          await pending;
        });
        expect(view.result.current.status).toBe('failed');
        if (variant === 'retired') {
          expect(view.result.current.data.monthlyTaken).toBeUndefined();
        } else {
          expect(view.result.current.data.monthlyTaken).toMatchObject({
            takenCount: 1,
          });
        }
        expect(reads).toBe(2);
      } finally {
        await view.unmount();
      }
    } finally {
      await original.f.close();
      await replacement.f.close();
    }
  },
);
