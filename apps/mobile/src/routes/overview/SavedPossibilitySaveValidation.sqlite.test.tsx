import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import * as artifactFreshness from '../../storage/conversationArtifactFreshness';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');

/** Validation stays at the save boundary. A report whose cited period still
 * matches what generation read is saved; one whose period changed after the
 * evidence was read is refused, so it never reaches any display. */
test.each(['unchanged', 'changed'] as const)(
  'saving a Possibility over an %s cited period',
  async period => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const scene = installOverviewNativeSceneFixture();
    const f = await healthContextFixture();
    installProtection();
    const validation = jest.spyOn(
      artifactFreshness,
      'assertConversationArtifactCurrent',
    );
    const { newStore, Screen, database } = await openFixture(f);
    const { send } = stockSender(f);
    const store = newStore();
    try {
      if (period === 'changed') {
        // Imported inside the cited period after generation's own evidence
        // check passed, so only the save boundary can notice it.
        const revalidate = f.registry.revalidateEvidence.bind(f.registry);
        f.registry.revalidateEvidence = async (...args) => {
          const result = await revalidate(...args);
          await createRecordRepository(database).put('health_observation', {
            ...healthObservation(
              'synthetic-after-read',
              'heart_rate',
              '2026-10-03T12:00:00Z',
            ),
            ingestedAt: '2026-10-04T00:00:00Z',
          });
          return result;
        };
      }
      await store.attachExisting('selected', 0, now);
      const view = await render(<Screen store={store} send={send} />);
      try {
        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        await send.mock.results[0]!.value.catch(() => undefined);
        const saved = await database.execute(
          "SELECT COUNT(*) AS n FROM conversation_artifacts WHERE json_extract(result_json, '$.entryIntent') = 'possibilities'",
        );
        if (period === 'unchanged') {
          // The accepted save ran the full evidence check.
          expect(validation).toHaveBeenCalled();
          expect(saved.rows[0]?.n).toBe(1);
          expect(await screen.findByText(answer.observations)).toBeVisible();
        } else {
          expect(saved.rows[0]?.n).toBe(0);
          await waitFor(() =>
            expect(screen.queryByText(answer.observations)).toBeNull(),
          );
        }
      } finally {
        await view.unmount();
      }
    } finally {
      store.dispose();
      validation.mockRestore();
      scene.restore();
      AppState.currentState = phase;
      f.close();
    }
  },
);
