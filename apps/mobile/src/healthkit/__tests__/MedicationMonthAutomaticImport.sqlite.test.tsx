import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { openConversationToolLoadStore } from '../../storage/testSupport/conversationToolLoadFixture';
import { syncHealthKitAutoSyncFeature } from '../autoSyncFeature';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { readProtectedMedicationMonth } from '../healthRecordsMedicationLibrary';
import { doseSample, medication, page } from '../medications/testSupport';
import type { HealthRecordsMedicationLoader } from '../healthRecordsMedicationLibrary';
import { useHealthRecordsMedicationSummary } from '../useHealthRecordsMedicationSummary';
import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';

jest.mock('../../storage/officialDatabaseClient', () => ({}));

test('the mounted medication card follows only committed automatic dose or definition changes', async () => {
  const store = await openConversationToolLoadStore();
  const effectiveAt = new Date(Date.now() - 60_000).toISOString();
  const sourceDose = (id: string) => ({
    ...doseSample('taken', 'Synthetic HealthKit'),
    id,
    startDate: effectiveAt,
    endDate: effectiveAt,
  });
  let response = page([sourceDose('seed-dose')], 'seed-anchor');
  let continuation: typeof response | undefined;
  let display = 'Synthetic medication';
  const options = {
    repository: store.records,
    medicationImportOwner: () => store.database,
    now: () => new Date().toISOString(),
    healthKit: {
      querySampleChanges: async ({ cursor }: { cursor: string | null }) =>
        continuation && cursor === 'pending-mixed-anchor'
          ? continuation
          : response,
      queryMedicationDefinitions: async () => ({
        status: 'completed' as const,
        availability: 'available' as const,
        readAuthorization: 'notObservable' as const,
        completeSnapshot: true,
        medications: [medication('medication-concept-1', display)],
      }),
    },
  };
  const sync = (refreshDoseHistory = false) =>
    syncHealthKitAutoSyncFeature('medications', effectiveAt, options, {
      replayWorkouts: false,
      refreshDoseHistory,
    });
  const load: HealthRecordsMedicationLoader = jest.fn(request =>
    readProtectedMedicationMonth(request!, async () => store.database),
  );
  try {
    expect(await sync()).toBe(false);
    const view = await render(
      <HealthRecordsLibraryScreen
        onBack={() => {}}
        onOpenDetail={() => {}}
        onOpenHealthImport={() => {}}
        loadObservations={async () => ({ records: [], nextCursor: null })}
        loadMedicationData={load}
      />,
    );
    try {
      await fireEvent.press(
        screen.getByTestId('health-record-filter-medications'),
      );
      expect(
        await screen.findByLabelText('Synthetic medication, 복용 확인 1건'),
      ).toBeVisible();
      expect(load).toHaveBeenCalledTimes(1);

      response = page([sourceDose('added-dose')], 'updated-anchor');
      await act(async () => {
        expect(await sync()).toBe(false);
      });
      const stored = await store.records.get(
        'dose_event',
        'healthkit-dose-event:added-dose',
      );
      expect(stored?.eventKind).toBe('observed');
      expect(
        await screen.findByLabelText('Synthetic medication, 복용 확인 2건'),
      ).toBeVisible();
      expect(load).toHaveBeenCalledTimes(2);

      response = page([sourceDose('added-dose')], 'replayed-anchor');
      await act(async () => {
        expect(await sync()).toBe(false);
      });
      expect(load).toHaveBeenCalledTimes(2);
      await fireEvent.press(screen.getByTestId('health-record-filter-all'));
      await fireEvent.press(
        screen.getByTestId('health-record-filter-medications'),
      );
      expect(load).toHaveBeenCalledTimes(2);

      display = 'Renamed synthetic medication';
      await act(async () => {
        expect(await sync()).toBe(false);
      });
      await waitFor(() =>
        expect(
          screen.getByLabelText('Renamed synthetic medication, 복용 확인 2건'),
        ).toBeVisible(),
      );
      expect(load).toHaveBeenCalledTimes(3);

      // A committed write to a different protected owner cannot wake this card.
      const other = await openConversationToolLoadStore();
      try {
        await act(async () => {
          expect(
            await syncHealthKitAutoSyncFeature(
              'medications',
              effectiveAt,
              {
                ...options,
                repository: other.records,
                medicationImportOwner: () => other.database,
              },
              { replayWorkouts: false, refreshDoseHistory: false },
            ),
          ).toBe(false);
        });
        expect(
          await other.records.get(
            'dose_event',
            'healthkit-dose-event:added-dose',
          ),
        ).not.toBeNull();
        expect(load).toHaveBeenCalledTimes(3);
      } finally {
        await other.f.close();
      }

      // A later canonical deletion announces all preceding committed changes.
      response = page(
        [sourceDose('mixed-added-dose')],
        'pending-mixed-anchor',
        [],
        true,
      );
      continuation = page([], 'settled-mixed-anchor', ['seed-dose']);
      await act(async () => {
        expect(await sync()).toBe(false);
      });
      continuation = undefined;
      expect(
        await screen.findByLabelText(
          'Renamed synthetic medication, 복용 확인 2건',
        ),
      ).toBeVisible();
      expect(load).toHaveBeenCalledTimes(4);

      // Explicit replay already has a separate route refresh signal upstream.
      response = page([sourceDose('explicit-dose')], 'explicit-anchor');
      await act(async () => {
        expect(await sync(true)).toBe(false);
      });
      expect(
        await store.records.get(
          'dose_event',
          'healthkit-dose-event:explicit-dose',
        ),
      ).not.toBeNull();
      expect(load).toHaveBeenCalledTimes(4);
    } finally {
      await view.unmount();
    }
  } finally {
    await store.f.close();
  }
});

test.each(['same-owner', 'replaced-after-stamp'] as const)(
  'held same-window read requires its exact owner when published: %s',
  async mode => {
    const shown = await openConversationToolLoadStore();
    const replacement = await openConversationToolLoadStore();
    const effectiveAt = new Date(Date.now() - 60_000).toISOString();
    const stamped = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let current = shown.database;
    await shown.records.put(
      'medication_definition',
      medicationDefinition('medication-1', effectiveAt),
    );
    await shown.records.put('dose_event', {
      ...importedDoseEvent('held-dose', effectiveAt, 'taken'),
      ingestedAt: effectiveAt,
    });
    const load: HealthRecordsMedicationLoader = jest.fn(async request => {
      const admitted = await readProtectedMedicationMonth(
        request!,
        async () => shown.database,
        candidate => current === candidate,
      );
      stamped.resolve();
      await release.promise;
      return admitted;
    });
    try {
      const hook = await renderHook(() =>
        useHealthRecordsMedicationSummary(load),
      );
      try {
        await stamped.promise;
        if (mode === 'replaced-after-stamp') current = replacement.database;
        await act(async () => release.resolve());
        expect(load).toHaveBeenCalledTimes(1);
        if (mode === 'same-owner') {
          expect(hook.result.current.status).toBe('ready');
          expect(hook.result.current.data.monthlyTaken).toMatchObject({
            takenCount: 1,
          });
        } else {
          expect(hook.result.current.status).toBe('failed');
          expect(hook.result.current.data.monthlyTaken).toBeUndefined();
        }
      } finally {
        await hook.unmount();
      }
    } finally {
      await shown.f.close();
      await replacement.f.close();
    }
  },
);
