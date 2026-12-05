import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { now } from './testSupport/overviewPossibilityFixture';
import { act, render, screen } from '@testing-library/react-native';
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

/** A saved report shows exactly what was saved. A write that only changes
 * what the cited period aggregates (here a counted non-measurement heart-rate
 * row, which no write trigger treats as removing the report) leaves the open
 * display and a reopened display on the saved body, with no recheck. */
test.each(['added', 'deleted'] as const)(
  'a saved Possibility stays as saved after a counted heart-rate row is %s',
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
        let preview = await mountStartupPreview(seeded.database);
        try {
          await act(async () => {
            await commitHealthKitChanges(repository, async writer => {
              if (change === 'deleted')
                return Number(
                  await writer.delete('health_observation', 'counted'),
                );
              await writer.put('health_observation', otherPulse('later'));
              return 0;
            });
          });
          expect(screen.getByText(answer.observations)).toBeVisible();
        } finally {
          await preview.unmount();
        }
        preview = await mountStartupPreview(seeded.database);
        try {
          expect(screen.getByText(answer.observations)).toBeVisible();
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

/** #3142: statistics enrichment only edits a row inside the saved period,
 * so an open saved Possibility stays shown and its row stays. */
test.each(['startup preview', 'live widget'] as const)(
  'resting heart-rate enrichment keeps an open saved Possibility: %s',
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
        expect(screen.getByText(answer.observations)).toBeVisible();
        expect(screen.queryByText(possibilityError)).toBeNull();
        const { rows } = await seeded.database.execute(
          'SELECT COUNT(*) AS n FROM conversation_artifacts',
        );
        expect(Number(rows[0]?.n)).toBeGreaterThan(0);
      } finally {
        await unmount();
        store?.dispose();
        controller.abort();
        seeded.close();
      }
    }),
);
