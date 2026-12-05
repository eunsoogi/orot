import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { now } from './testSupport/overviewPossibilityFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSyncSupport';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const possibilityEmpty = '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.';

// A numeric heart-rate row of a non-measurement kind: the measurements
// report's heart-rate activity context counts it.
const otherPulse = (id: string) => ({
  ...healthObservation(id, 'heart_rate', '2026-10-03T12:00:00Z'),
  observationKind: 'other' as const,
  ingestedAt: '2026-10-04T00:00:00Z',
});

// A resting heart-rate row imported without its sample statistics.
const resting = healthKitSample('restingHeartRate', {
  id: 'synthetic-resting',
  value: 61.25,
  startDate: '2026-10-03T10:00:00.000Z',
  endDate: '2026-10-03T11:00:00.000Z',
});
const importResting = async (repository: RecordRepository) => {
  const result = await syncCommonObservationChanges({
    feature: 'restingHeartRate',
    repository,
    now: () => '2026-10-04T00:00:00Z',
    healthKit: healthKit([page({ addedSamples: [resting], cursor: 'a1' })]),
  });
  expect(result.upserted).toBe(1);
};
// The same row again with its statistics, from the recent-sample refresh.
const enrichResting = (repository: RecordRepository) =>
  syncCommonObservationChanges({
    feature: 'restingHeartRate',
    repository,
    now: () => '2026-10-05T00:00:00Z',
    healthKit: healthKit([page({ cursor: 'a2' })]),
    refreshDerivedSamples: async () => ({
      availability: 'available',
      status: 'completed',
      readAuthorization: 'notObservable',
      samples: [
        {
          ...resting,
          heartRateSampleSummary: {
            count: 4,
            minimum: 50,
            maximum: 81,
            mean: 61.25,
          },
        },
      ],
    }),
  });

async function withScene(work: () => Promise<void>) {
  const appState = AppState.currentState;
  const native = NativeModules.ConversationExecutionModule;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  const scene = installOverviewNativeSceneFixture();
  try {
    await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    NativeModules.ConversationExecutionModule = native;
  }
}

/** At a Glance relies on write-time invalidation rather than recomputing a
 * saved period, so every row the period's report counts must remove the
 * saved report when it is added or deleted. A reopened display then reads a
 * verified absence, never the previous body. */
test.each(['added', 'deleted'] as const)(
  'a counted non-measurement heart-rate row %s inside a saved period hides the saved Possibility',
  change =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport(
        'possibility',
        controller.signal,
        undefined,
        change === 'deleted'
          ? {
              seedPeriod: repository =>
                repository.put('health_observation', otherPulse('counted')),
            }
          : {},
      );
      const repository = createRecordRepository(seeded.database);
      try {
        if (change === 'added')
          await repository.put('health_observation', otherPulse('later'));
        else
          await commitHealthKitChanges(repository, async writer =>
            Number(await writer.delete('health_observation', 'counted')),
          );
        const { rows } = await seeded.database.execute(
          'SELECT id FROM conversation_artifacts',
        );
        expect(rows).toEqual([]);
        const preview = await mountStartupPreview(seeded.database);
        try {
          expect(screen.queryByText(answer.observations)).toBeNull();
          expect(screen.getByText(possibilityEmpty)).toBeVisible();
          expect(screen.queryByText(possibilityError)).toBeNull();
        } finally {
          await preview.unmount();
        }
      } finally {
        controller.abort();
        seeded.close();
      }
    }),
);

/** Statistics enrichment edits a counted row, so storage removes the saved
 * report; the commit must announce it so an open display withdraws it at
 * once rather than on the next launch. */
test.each(['startup preview', 'live widget'] as const)(
  'resting heart-rate enrichment withdraws an open saved Possibility: %s',
  surface =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport(
        'possibility',
        controller.signal,
        undefined,
        { seedPeriod: importResting },
      );
      const repository = createRecordRepository(seeded.database);
      const store = surface === 'live widget' ? seeded.newStore() : undefined;
      let unmount: () => Promise<void>;
      if (store) {
        await store.attachExisting('selected', 0, now);
        const view = await render(
          <seeded.Screen store={store} send={jest.fn()} />,
        );
        unmount = () => view.unmount();
      } else unmount = (await mountStartupPreview(seeded.database)).unmount;
      try {
        expect(await screen.findByText(answer.observations)).toBeVisible();
        let result: Awaited<ReturnType<typeof enrichResting>> | undefined;
        await act(async () => {
          result = await enrichResting(repository);
        });
        expect(result).toMatchObject({ status: 'complete', deleted: 0 });
        const stored = await repository.get(
          'health_observation',
          'healthkit:restingHeartRate:synthetic-resting',
        );
        expect(stored?.heartRateSampleSummary?.count).toBe(4);
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
        expect(screen.queryByText(possibilityError)).toBeNull();
      } finally {
        await unmount();
        store?.dispose();
        controller.abort();
        seeded.close();
      }
    }),
);
