import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  spyValidation,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { response } from '../../ragConversation/testSupport/conversationEnvelopeFixtures';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

let app: ReturnType<typeof captureOverviewAppState>;
beforeAll(() => {
  app = captureOverviewAppState();
});
afterAll(() => app.restore());

const bodyA = 'Synthetic observation saved by model A.';
const bodyB = 'Synthetic observation saved by model B.';

/** QA order: model A saves, model B saves later in its own conversation,
 * then the user returns to A's conversation, whose live widget still holds
 * A's report. Cold preview, the returning live widget and a conversation
 * switch all show B's body, the latest, read as saved. */
test('A saves, B saves, returning to A shows B everywhere', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'possibility',
      controller.signal,
    );
    const validation = spyValidation();
    const cleanup: (() => void)[] = [];
    let unmount: (() => Promise<void>) | undefined;
    try {
      const { send, generate: model } = stockSender(seeded.fixture);
      const generate = async (
        store: ReturnType<typeof seeded.newStore>,
        id: string,
        savedAt: string,
        observations: string,
      ) => {
        model.mockResolvedValue(
          response({
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: { ...answer, observations },
            },
            citations: [seeded.fixture.item.evidenceId],
          }),
        );
        Object.assign(seeded.continuous, { id, savedAt });
        await store.attachExisting(id, 0, savedAt);
        ({ unmount } = await render(
          <seeded.Screen store={store} send={send} />,
        ));
        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        expect(await screen.findByText(observations)).toBeVisible();
        await unmount();
        unmount = undefined;
      };
      const a = seeded.newStore();
      cleanup.push(a.dispose);
      await generate(a, 'selected', '2026-10-06T00:00:00.000Z', bodyA);
      const generation = await seeded.storage.currentGeneration();
      await seeded.storage.createSession('synthetic-b', generation);
      const b = seeded.newStore();
      cleanup.push(b.dispose);
      await generate(b, 'synthetic-b', '2026-10-07T00:00:00.000Z', bodyB);
      const onlyB = () => {
        expect(screen.getByText(bodyB)).toBeVisible();
        expect(screen.queryByText(bodyA)).toBeNull();
        expect(screen.queryByText(answer.observations)).toBeNull();
      };

      // Hiding B's conversation shows A's; an undo shows B's again in the
      // open first preview, without reopening it.
      const hideAndUndo = async () => {
        let version = -1;
        await act(async () => {
          version =
            (await seeded.storage.hideSession(
              'synthetic-b',
              (
                await seeded.database.execute(
                  "SELECT version FROM conversation_artifact_sessions WHERE id = 'synthetic-b'",
                )
              ).rows[0]!.version as number,
            )) ?? -1;
        });
        expect(await screen.findByText(bodyA)).toBeVisible();
        expect(screen.queryByText(bodyB)).toBeNull();
        await act(async () => {
          await seeded.storage.undoHiddenSession('synthetic-b', version);
        });
        expect(await screen.findByText(bodyB)).toBeVisible();
        onlyB();
      };
      validation.reset();
      const preview = await mountStartupPreview(seeded.database);
      try {
        onlyB();
        await hideAndUndo();
      } finally {
        await preview.unmount();
      }
      // Returning to A's conversation: its live widget holds A's stamp.
      // QA RETURN-A: preview, live handoff, then the same screen reopened.
      for (let open = 0; open < 2; open++) {
        ({ unmount } = await render(<seeded.Screen store={a} send={send} />));
        await screen.findByText(bodyB);
        onlyB();
        await unmount();
        unmount = undefined;
      }
      // A conversation switch to A's conversation, freshly restored.
      Object.assign(seeded.continuous, { id: 'selected' });
      const back = seeded.newStore();
      cleanup.push(back.dispose);
      await back.attachExisting('selected', 0, '2026-10-06T00:00:00.000Z');
      ({ unmount } = await render(<seeded.Screen store={back} send={send} />));
      await screen.findByText(bodyB);
      onlyB();
      await hideAndUndo();
      expect(validation.calls()).toEqual([0, 0, 0]);
    } finally {
      await unmount?.();
      for (const dispose of cleanup) dispose();
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));
