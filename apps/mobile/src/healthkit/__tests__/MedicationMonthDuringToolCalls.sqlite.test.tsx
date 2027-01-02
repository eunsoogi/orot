import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  openConversationToolLoadStore,
  runSyntheticToolCalls,
} from '../../storage/testSupport/conversationToolLoadFixture';
import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { readProtectedMedicationMonth } from '../healthRecordsMedicationLibrary';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

jest.mock('../../storage/officialDatabaseClient', () => ({}));

// Another Conversation keeps calling local tools while the medication filter
// opens. The stored dose is shown every time; deleting it is still reflected.
test.each([false, true])(
  'the monthly medication card during tool calls, tools=%s',
  async tools => {
    const store = await openConversationToolLoadStore();
    const at = new Date(Date.now() - 60_000).toISOString();
    await store.records.put(
      'medication_definition',
      medicationDefinition('medication-1', at),
    );
    await store.records.put('dose_event', {
      ...importedDoseEvent('dose-current', at, 'taken'),
      ingestedAt: at,
    });
    const traffic = tools ? runSyntheticToolCalls(store) : undefined;
    const shown: string[] = [];
    const open = async () => {
      const view = await render(
        <HealthRecordsLibraryScreen
          onBack={() => {}}
          onOpenDetail={() => {}}
          onOpenHealthImport={() => {}}
          loadObservations={async () => ({ records: [], nextCursor: null })}
          loadMedicationData={request =>
            readProtectedMedicationMonth(request!, async () => store.database)
          }
        />,
      );
      try {
        await fireEvent.press(
          screen.getByTestId('health-record-filter-medications'),
        );
        await waitFor(() =>
          expect(screen.queryByTestId('health-records-loading')).toBeNull(),
        );
        shown.push(
          screen.queryByTestId('health-records-error')
            ? 'error'
            : screen.queryByLabelText('Synthetic medication, 복용 확인 1건')
              ? 'taken'
              : 'other',
        );
      } finally {
        await view.unmount();
      }
    };
    try {
      if (traffic)
        while (traffic.calls() < 1)
          await new Promise(resolve => setTimeout(resolve, 1));
      for (let index = 0; index < 4; index++) await open();
      expect(shown).toEqual(Array(4).fill('taken'));
      await store.records.delete('dose_event', 'dose-current');
      await open();
      expect(shown[4]).not.toBe('taken');
      expect(shown[4]).not.toBe('error');
    } finally {
      await traffic?.stop();
      await store.f.close();
    }
  },
);

test('the month read returns the stored count through continuous tool calls', async () => {
  const store = await openConversationToolLoadStore();
  await store.records.put(
    'medication_definition',
    medicationDefinition('medication-1', '2026-10-02T00:00:00.000Z'),
  );
  await store.records.put(
    'dose_event',
    importedDoseEvent('dose-1', '2026-10-01T08:00:00.000Z', 'taken'),
  );
  const traffic = runSyntheticToolCalls(store);
  try {
    while (traffic.calls() < 1)
      await new Promise(resolve => setTimeout(resolve, 1));
    const counts: unknown[] = [];
    for (let index = 0; index < 8; index++) {
      const month = await readProtectedMedicationMonth(
        {
          fromInclusive: '2026-09-20T00:00:00Z',
          toInclusive: '2026-10-20T00:00:00Z',
          monthlyTakenOnly: true,
        },
        async () => store.database,
      );
      const taken = month.monthlyTaken;
      counts.push(
        taken?.status === 'unverified' ? 'unverified' : taken?.takenCount,
      );
      await new Promise(resolve => setTimeout(resolve, 1 + (index % 3)));
    }
    expect(counts).toEqual(Array(8).fill(1));
  } finally {
    await traffic.stop();
    await store.f.close();
  }
});
