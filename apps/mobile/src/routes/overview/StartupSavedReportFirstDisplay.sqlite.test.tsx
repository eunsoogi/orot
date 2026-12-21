import '../../../test-support/mocks/conversationExecution';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import * as periods from '../../storage/symptomSummaryPeriods';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').removableKeychainMock(),
);

const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const possibilityEmpty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
// Synthetic heart-rate volume inside the cited period.
const periodObservations = 400;

async function withStartupScene<T>(work: () => Promise<T>) {
  const appState = AppState.currentState;

  AppState.currentState = 'active';
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  });
  const scene = installOverviewNativeSceneFixture();
  try {
    return await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    restoreExecution();
  }
}

/** First display reads the exact committed body without recomputing the
 * cited period's health context. Changes that must hide a saved report are
 * applied when they are written (the Possibility artifact is removed with the
 * changed period or deleted record), so display never needs the full check. */
test.each([
  ['possibility', 'an unchanged cited period'],
  ['possibility', 'a later sample in its cited period'],
  ['possibility', 'a deleted cited record'],
] as const)('cold saved %s first display with %s', async (mode, change) =>
  withStartupScene(async () => {
    const controller = new AbortController();
    const recompute = jest.spyOn(periods, 'assertSummaryPeriodCurrent');
    const seeded = await seedStartupSavedReport(
      mode,
      controller.signal,
      undefined,
      { periodObservations },
    );
    const { database } = seeded;
    const repository = createRecordRepository(database);
    try {
      if (change === 'a later sample in its cited period') {
        // Imported after the report was saved; the period revision changes.
        await repository.put('health_observation', {
          ...healthObservation(
            'synthetic-later-sample',
            'heart_rate',
            '2026-10-03T12:00:00Z',
          ),
          ingestedAt: '2026-10-06T00:00:00Z',
        });
      } else if (change === 'a deleted cited record') {
        // The saved report cites this record; HealthKit then deletes it.
        await repository.put(
          'health_observation',
          healthObservation(
            'synthetic-cited',
            'heart_rate',
            '2012-06-01T00:00:00Z',
          ),
        );
        await database.execute(
          "INSERT INTO conversation_artifact_sources SELECT id, 'health_observation', 'synthetic-cited' FROM conversation_artifacts",
        );
        await commitHealthKitChanges(repository, async writer =>
          Number(await writer.delete('health_observation', 'synthetic-cited')),
        );
      }
      recompute.mockClear();
      const preview = await mountStartupPreview(database);
      try {
        // #3142: a later sample only changes the period aggregate; the saved
        // Possibility stays. A deleted directly cited record still withdraws it.
        if (mode === 'possibility' && change === 'a deleted cited record') {
          // Withdrawn evidence never reaches the screen, and
          // absence is verified rather than reported as a failure.
          expect(screen.queryByText(answer.observations)).toBeNull();
          expect(await screen.findByText(possibilityEmpty)).toBeVisible();
        } else {
          expect(screen.getByText(answer.observations)).toBeVisible();
        }
        expect(screen.queryByText(possibilityError)).toBeNull();
        // No whole-period health context recomputation on first display.
        expect(recompute).not.toHaveBeenCalled();
      } finally {
        await preview.unmount();
      }
    } finally {
      recompute.mockRestore();
      controller.abort();
      seeded.close();
    }
  }),
);
